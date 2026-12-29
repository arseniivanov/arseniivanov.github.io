import './theme.js';

const DATA_SOURCE = 'benchmarks.json';

const PROVIDER_COLORS_LIGHT = {
  "OpenAI": "#0f766e",
  "Anthropic": "#c2593f",
  "Google": "#2563eb",
  "DeepSeek": "#6d28d9",
  "Qwen / Alibaba": "#b45309",
  "xAI": "#be185d",
  "Meta": "#0284c7",
  "Moonshot / Kimi": "#7e22ce",
  "Z.ai / GLM": "#0d9488",
  "MiniMax": "#e11d48",
  "Mistral": "#c2410c",
  "Amazon": "#a16207",
  "Other": "#64748b",
};

const PROVIDER_COLORS_DARK = {
  "OpenAI": "#34d399",
  "Anthropic": "#e88b72",
  "Google": "#6ea8fe",
  "DeepSeek": "#a78bfa",
  "Qwen / Alibaba": "#f59e0b",
  "xAI": "#f472b6",
  "Meta": "#38bdf8",
  "Moonshot / Kimi": "#c084fc",
  "Z.ai / GLM": "#2dd4bf",
  "MiniMax": "#fb7185",
  "Mistral": "#fb923c",
  "Amazon": "#facc15",
  "Other": "#94a3b8",
};

const DEFAULT_WEIGHTS = {
  livebench: 1.5, epoch: 1.5, arena: 1.5,
  aa: 1.0, vals: 1.0, simplebench: 1.0, intelligence: 1.0,
  swe_rebench: 1.0, tbench: 1.0, codegolf: 0.75, aibenchy: 0.75,
  pretrainbench: 1.0, kernelbench: 1.0,
};

const X_AXIS_META = {
  sub_entry_price: {
    label: "Subscription Entry Plan ($ / month to unlock)",
    fmt: (v) => (v <= 0.01 ? "Free" : `$${fmtNum(v)}/mo`),
    lowerBetter: true,
    allowZero: true,
    defaultScale: "value",
  },
  sub_best_per_1x: {
    label: "Best Subscription Cost ($ / mo per 1× usage across 5×/10×/20× tiers)",
    fmt: (v) => (v <= 0.01 ? "Free" : `$${fmtNum(v)}/1×`),
    lowerBetter: true,
    allowZero: true,
    defaultScale: "value",
  },
  blended_price: {
    label: "API Blended Price ($ / 1M tokens, 3:1 in:out)",
    fmt: (v) => `$${fmtNum(v)}`,
    lowerBetter: true,
    allowZero: false,
    defaultScale: "log",
  },
  effective_cost_index: {
    label: "Measured Benchmark Run Cost (× median)",
    fmt: (v) => `${fmtNum(v)}×`,
    lowerBetter: true,
    allowZero: false,
    defaultScale: "log",
  },
  cost_livebench: { label: "LiveBench 2.0 Total Run Cost ($)", fmt: (v) => `$${fmtNum(v)}`, lowerBetter: true, allowZero: false, defaultScale: "log" },
  cost_aa: { label: "Artificial Analysis Eval Cost / Task ($)", fmt: (v) => `$${fmtNum(v)}`, lowerBetter: true, allowZero: false, defaultScale: "log" },
  cost_vals: { label: "Vals Index Run Cost ($)", fmt: (v) => `$${fmtNum(v)}`, lowerBetter: true, allowZero: false, defaultScale: "log" },
  cost_swe_rebench: { label: "SWE-rebench Cost / Issue ($)", fmt: (v) => `$${fmtNum(v)}`, lowerBetter: true, allowZero: false, defaultScale: "log" },
  cost_tbench: { label: "Terminal-Bench Run Cost ($)", fmt: (v) => `$${fmtNum(v)}`, lowerBetter: true, allowZero: false, defaultScale: "log" },
  output_speed: { label: "Output Generation Speed (tokens / sec)", fmt: (v) => `${Math.round(v)} tok/s`, lowerBetter: false, allowZero: false, defaultScale: "value" },
};

const state = {
  data: null,
  weights: { ...DEFAULT_WEIGHTS },
  xAxis: "blended_price",
  yAxis: "composite",
  xScale: "log",
  minCoverage: 3,
  refusalEnabled: true,   // Enabled by default
  refusalMode: "ml",
  refusalStrength: 0.25,
  subMetric: "per_1x",
  subBudget: "all",
  showLabels: true,
  pinnedIds: [],
  autoCompare: true,
  sortKey: "score",
  sortDir: "desc",
};

let chartFrontier = null;
let chartSubscriptions = null;
let chartProfile = null;
let chartBurn = null;

function currentTheme() {
  return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
}

function fmtNum(v) {
  if (v === null || v === undefined || Number.isNaN(v)) return "—";
  if (v >= 100) return v.toFixed(0);
  if (v >= 10) return v.toFixed(1);
  if (v >= 1) return v.toFixed(2);
  if (v >= 0.01) return v.toFixed(3);
  return v.toFixed(4);
}

function providerColor(p) {
  const map = currentTheme() === "dark" ? PROVIDER_COLORS_DARK : PROVIDER_COLORS_LIGHT;
  return map[p] || map.Other;
}

function getXValue(m, axisKey) {
  if (axisKey === "sub_entry_price") return m.sub_entry_price;
  if (axisKey === "sub_best_per_1x") return m.sub_best_per_1x;
  if (axisKey === "blended_price") return m.blended_price;
  if (axisKey === "effective_cost_index") return m.effective_cost_index;
  if (axisKey === "output_speed") return m.output_speed;
  if (axisKey.startsWith("cost_")) {
    const bid = axisKey.slice(5);
    return m.eval_costs ? m.eval_costs[bid] ?? null : null;
  }
  return null;
}

function getActiveRefusalPct(m) {
  const ml = m.ml_refusal_pct || 0;
  const sp = m.speech_denial_pct;
  if (state.refusalMode === "ml") return ml;
  if (state.refusalMode === "speech") return sp !== null && sp !== undefined ? sp : null;
  const rMl = ml / 100;
  const rSp = (sp !== null && sp !== undefined ? sp : 0) / 100;
  return Number(((1 - (1 - rMl) * (1 - rSp)) * 100).toFixed(1));
}

function applyRefusalPenalty(baseVal, refusalPct) {
  if (!state.refusalEnabled || baseVal === null || baseVal === undefined) return baseVal;
  if (refusalPct === null || refusalPct === undefined || refusalPct <= 0) return baseVal;
  const factor = Math.max(0.05, 1 - state.refusalStrength * (refusalPct / 100));
  return Number((baseVal * factor).toFixed(2));
}

function computeModelMetrics(models) {
  const activeBenchIds = Object.entries(state.weights)
    .filter(([, w]) => w > 0)
    .map(([id]) => id);

  return models.map((m) => {
    let wSum = 0;
    let valSum = 0;
    let activeCov = 0;
    for (const bid of activeBenchIds) {
      const s = m.aligned_scores ? m.aligned_scores[bid] : null;
      if (s !== null && s !== undefined) {
        const w = state.weights[bid];
        valSum += s * w;
        wSum += w;
        activeCov += 1;
      }
    }
    const baseComposite = wSum > 0 ? Number((valSum / wSum).toFixed(2)) : null;
    const refusalPct = getActiveRefusalPct(m);
    const adjustedComposite = applyRefusalPenalty(baseComposite, refusalPct);

    const baseY =
      state.yAxis === "composite"
        ? baseComposite
        : (m.raw_scores ? m.raw_scores[state.yAxis] ?? null : null);
    const yVal =
      state.yAxis === "composite"
        ? adjustedComposite
        : applyRefusalPenalty(baseY, refusalPct);

    const xVal = getXValue(m, state.xAxis);

    return {
      ...m,
      base_score: baseComposite,
      dynamic_score: adjustedComposite,
      score_delta:
        baseComposite !== null && adjustedComposite !== null
          ? Number((adjustedComposite - baseComposite).toFixed(2))
          : 0,
      active_refusal_pct: refusalPct,
      active_cov: activeCov,
      base_y_val: baseY,
      y_val: yVal,
      x_val: xVal,
    };
  });
}

function isValidX(v, meta) {
  if (v === null || v === undefined || Number.isNaN(v)) return false;
  return meta.allowZero ? v >= 0 : v > 0;
}

function computePareto(rows, meta, yKey = "y_val") {
  const pts = rows.filter(
    (r) => isValidX(r.x_val, meta) && r[yKey] !== null && r[yKey] !== undefined
  );
  if (meta.lowerBetter) {
    pts.sort((a, b) => a.x_val - b.x_val || b[yKey] - a[yKey]);
  } else {
    pts.sort((a, b) => b.x_val - a.x_val || b[yKey] - a[yKey]);
  }
  const frontier = [];
  let bestY = -Infinity;
  for (const p of pts) {
    if (p[yKey] > bestY) {
      frontier.push(p);
      bestY = p[yKey];
    }
  }
  return frontier;
}

function getFilteredModels() {
  if (!state.data) {
    return { all: [], filtered: [], pareto: [], paretoSet: new Set(), basePareto: [], baseParetoSet: new Set() };
  }
  const computed = computeModelMetrics(state.data.models);
  const activeBenchCount = Object.values(state.weights).filter((w) => w > 0).length;
  const effectiveMinCov = Math.min(state.minCoverage, Math.max(1, activeBenchCount));

  const filtered = computed.filter((m) => m.active_cov >= effectiveMinCov);

  const xMeta = X_AXIS_META[state.xAxis];
  const basePareto = computePareto(filtered, xMeta, "base_y_val");
  const baseParetoSet = new Set(basePareto.map((m) => m.id));
  const pareto = computePareto(filtered, xMeta, "y_val");
  const paretoSet = new Set(pareto.map((m) => m.id));

  return { all: computed, filtered, pareto, paretoSet, basePareto, baseParetoSet };
}

function themeTokens() {
  const cs = getComputedStyle(document.body);
  const dark = currentTheme() === "dark";
  return {
    dark,
    text: cs.getPropertyValue("--text-color").trim() || (dark ? "#e3e6db" : "#222b29"),
    muted: cs.getPropertyValue("--text-color-light").trim() || (dark ? "#aab7af" : "#535e59"),
    border: cs.getPropertyValue("--border-color").trim() || (dark ? "#2a3937" : "#dedfd5"),
    borderStrong: cs.getPropertyValue("--border-color-strong").trim() || (dark ? "#415452" : "#bdc7bd"),
    surface: cs.getPropertyValue("--bench-surface").trim() || (dark ? "#15201f" : "#fbfaf4"),
    surface2: cs.getPropertyValue("--bench-surface-2").trim() || (dark ? "#1c2928" : "#ebede4"),
    accent: cs.getPropertyValue("--accent-color").trim() || (dark ? "#9bd8c4" : "#116354"),
    pareto: cs.getPropertyValue("--bench-pareto").trim() || (dark ? "#9bd8c4" : "#116354"),
    refusal: cs.getPropertyValue("--bench-refusal").trim() || (dark ? "#e8a848" : "#b45309"),
    danger: cs.getPropertyValue("--bench-danger").trim() || (dark ? "#f08080" : "#b42318"),
  };
}

function pickDefaultCompare(pareto, filtered) {
  if (pareto.length >= 3) {
    const sorted = [...pareto].sort((a, b) => b.y_val - a.y_val);
    const flagship = sorted[0];
    const mid = sorted[Math.floor(sorted.length / 2)];
    const budget = sorted[sorted.length - 1];
    return [...new Set([flagship.id, mid.id, budget.id])];
  }
  return [...filtered]
    .sort((a, b) => (b.dynamic_score || 0) - (a.dynamic_score || 0))
    .slice(0, 3)
    .map((m) => m.id);
}

function renderRefusalStatus(pareto, basePareto, paretoSet, baseParetoSet) {
  const bar = document.getElementById("refusal-bar");
  const status = document.getElementById("refusal-status");
  bar.classList.toggle("active", state.refusalEnabled);

  if (!state.refusalEnabled) {
    status.textContent =
      "Off · Toggle on to proportionally penalize refusing models and reveal the refusal-adjusted Pareto curve";
    return;
  }

  const dropped = basePareto.filter((m) => !paretoSet.has(m.id)).map((m) => m.name);
  const entered = pareto.filter((m) => !baseParetoSet.has(m.id)).map((m) => m.name);

  const parts = [`Score × (1 − ${state.refusalStrength.toFixed(2)} × refusal%)`];
  if (dropped.length) parts.push(`Dropped off frontier: ${dropped.slice(0, 3).join(", ")}${dropped.length > 3 ? "…" : ""}`);
  if (entered.length) parts.push(`New on frontier: ${entered.slice(0, 3).join(", ")}${entered.length > 3 ? "…" : ""}`);
  status.textContent = parts.join(" · ");
}

function renderKPIs(filtered, pareto) {
  const totalBenches = state.data.benchmarks.length;
  const xMeta = X_AXIS_META[state.xAxis];
  const byCap = [...filtered]
    .filter((m) => m.y_val !== null)
    .sort((a, b) => b.y_val - a.y_val);

  const top = byCap[0];
  document.getElementById("kpi-top-model").textContent = top ? top.name : "—";
  const topCostTxt = top
    ? top.sub_entry_price !== null && top.sub_entry_price !== undefined
      ? `${top.sub_entry_price === 0 ? "Free" : "$" + fmtNum(top.sub_entry_price) + "/mo"} (${top.sub_entry_plan})`
      : top.blended_price != null
      ? `$${fmtNum(top.blended_price)}/1M`
      : "cost n/a"
    : "";
  document.getElementById("kpi-top-sub").textContent = top
    ? `${fmtNum(top.y_val)} · ${topCostTxt} · ${top.coverage}/${totalBenches} benches`
    : "No matching models";

  let bestVal = null;
  if (pareto.length > 0 && xMeta.lowerBetter) {
    bestVal = pareto.reduce((best, m) => {
      const eff = m.y_val - 9.5 * Math.log10(Math.max(m.x_val, 0.25));
      if (!best || eff > best._eff) return { ...m, _eff: eff };
      return best;
    }, null);
  } else if (pareto.length > 0) {
    bestVal = pareto[0];
  }

  document.getElementById("kpi-value-model").textContent = bestVal ? bestVal.name : "—";
  document.getElementById("kpi-value-sub").textContent = bestVal
    ? `${fmtNum(bestVal.y_val)} @ ${xMeta.fmt(bestVal.x_val)}`
    : "—";
}

function renderPinnedBar(allModels) {
  const bar = document.getElementById("pinned-bar");
  const byId = new Map(allModels.map((m) => [m.id, m]));
  bar.innerHTML = "";
  for (const id of state.pinnedIds) {
    const m = byId.get(id);
    if (!m) continue;
    const el = document.createElement("span");
    el.className = "pinned-chip";
    el.innerHTML = `<span class="chip-dot" style="background:${providerColor(m.provider)}"></span>${escapeHtml(m.name)} <button type="button" title="Unpin" data-unpin="${id}">×</button>`;
    bar.appendChild(el);
  }
  bar.querySelectorAll("button[data-unpin]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const uid = btn.getAttribute("data-unpin");
      state.autoCompare = false;
      state.pinnedIds = state.pinnedIds.filter((x) => x !== uid);
      renderAll();
    });
  });
}

function plotX(rawX, meta) {
  if (state.xScale === "log" && meta.allowZero && rawX <= 0) return 0.5;
  return rawX;
}

function renderFrontierChart(filtered, pareto, paretoSet, basePareto, baseParetoSet) {
  const tk = themeTokens();
  const xMeta = X_AXIS_META[state.xAxis];
  const yBench = state.data.benchmarks.find((b) => b.id === state.yAxis);
  const yBaseLabel = yBench ? `${yBench.name} (${yBench.unit})` : "Composite Capability Score (0–100)";
  const yLabel = state.refusalEnabled ? `${yBaseLabel} [Refusal-Adjusted]` : yBaseLabel;

  document.getElementById("hero-title").textContent =
    `${yBench ? yBench.short : "Capability"} vs. ${xMeta.label.split("(")[0].trim()}` +
    (state.refusalEnabled ? " — Refusal-Adjusted Pareto Curve" : "");
  document.getElementById("hero-subtitle").textContent = state.refusalEnabled
    ? "Solid amber curve = refusal-adjusted Pareto frontier. Dotted line = unpenalized Pareto frontier; vertical drops show penalized models."
    : "Dashed curve marks the Pareto frontier (highest capability for any cost). Click any model to pin it for side-by-side comparison.";

  const plotRows = filtered.filter((m) => isValidX(m.x_val, xMeta) && m.y_val !== null);

  const byProvider = new Map();
  for (const m of plotRows) {
    if (!byProvider.has(m.provider)) byProvider.set(m.provider, []);
    byProvider.get(m.provider).push(m);
  }

  const top4 = new Set(
    [...plotRows].sort((a, b) => b.y_val - a.y_val).slice(0, 4).map((m) => m.id)
  );
  const pinnedSet = new Set(state.pinnedIds);
  const droppedFrontierIds = new Set(
    state.refusalEnabled ? basePareto.filter((m) => !paretoSet.has(m.id)).map((m) => m.id) : []
  );

  const series = [];

  if (state.refusalEnabled && basePareto.length >= 2) {
    const sortedBase = [...basePareto].sort((a, b) => a.x_val - b.x_val);
    series.push({
      name: "Original Pareto (Unpenalized)",
      type: "line",
      data: sortedBase.map((m) => [plotX(m.x_val, xMeta), m.base_y_val]),
      symbol: "circle",
      symbolSize: 5,
      itemStyle: { color: tk.muted, opacity: 0.45 },
      lineStyle: { color: tk.muted, width: 1.6, type: "dotted", opacity: 0.7 },
      silent: true,
      z: 1,
    });

    const dropLines = [];
    for (const m of plotRows) {
      if (m.base_y_val !== null && m.base_y_val - m.y_val >= 1.5) {
        const px = plotX(m.x_val, xMeta);
        dropLines.push([{ coord: [px, m.base_y_val] }, { coord: [px, m.y_val] }]);
      }
    }
    if (dropLines.length) {
      series.push({
        name: "Refusal Drop",
        type: "scatter",
        data: [],
        silent: true,
        z: 2,
        markLine: {
          silent: true,
          symbol: ["circle", "arrow"],
          symbolSize: [4, 7],
          lineStyle: { color: tk.refusal, width: 1.4, type: "dashed", opacity: 0.65 },
          label: { show: false },
          data: dropLines,
        },
      });
    }
  }

  if (pareto.length >= 2) {
    const sortedFrontier = [...pareto].sort((a, b) => a.x_val - b.x_val);
    const curveColor = state.refusalEnabled ? tk.refusal : tk.pareto;
    series.push({
      name: state.refusalEnabled ? "New Pareto (Refusal-Adjusted)" : "Pareto Frontier",
      type: "line",
      data: sortedFrontier.map((m) => [plotX(m.x_val, xMeta), m.y_val]),
      symbol: "none",
      smooth: false,
      lineStyle: {
        color: curveColor,
        width: state.refusalEnabled ? 2.6 : 2.2,
        type: state.refusalEnabled ? "solid" : "dashed",
      },
      areaStyle: {
        color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
          {
            offset: 0,
            color: state.refusalEnabled
              ? tk.dark
                ? "rgba(232, 168, 72, 0.14)"
                : "rgba(180, 83, 9, 0.10)"
              : tk.dark
              ? "rgba(155, 216, 196, 0.13)"
              : "rgba(17, 99, 84, 0.09)",
          },
          { offset: 1, color: "rgba(17, 99, 84, 0.0)" },
        ]),
      },
      silent: true,
      z: 2,
    });
  }

  const totalBenches = state.data.benchmarks.length;

  for (const [prov, items] of byProvider.entries()) {
    const col = providerColor(prov);
    series.push({
      name: prov,
      type: "scatter",
      z: 4,
      data: items.map((m) => {
        const isPar = paretoSet.has(m.id);
        const isPin = pinnedSet.has(m.id);
        const isDropped = droppedFrontierIds.has(m.id);
        const showLbl = state.showLabels && (isPar || isPin || isDropped || top4.has(m.id));
        const borderCol = isPin
          ? tk.text
          : isPar
          ? state.refusalEnabled
            ? tk.refusal
            : tk.pareto
          : isDropped
          ? tk.danger
          : "transparent";

        return {
          value: [plotX(m.x_val, xMeta), m.y_val],
          model: m,
          symbolSize: isPin ? 16 : isPar ? 13 : Math.max(7, Math.min(12, 5 + m.coverage * 0.55)),
          itemStyle: {
            color: col,
            opacity: isPin || isPar ? 0.96 : isDropped ? 0.88 : 0.72,
            borderColor: borderCol,
            borderWidth: isPin ? 2.5 : isPar || isDropped ? 2 : 0,
          },
          label: {
            show: showLbl,
            formatter: isDropped ? `${m.name} (-${Math.round(m.active_refusal_pct)}%)` : m.name,
            position: isDropped ? "bottom" : "top",
            distance: 6,
            color: isDropped ? tk.refusal : isPar || isPin ? tk.text : tk.muted,
            fontSize: isPin ? 11.5 : 10.5,
            fontWeight: isPar || isPin ? 600 : 450,
          },
        };
      }),
      emphasis: { scale: 1.35, focus: "none" },
      labelLayout: { hideOverlap: true },
    });
  }

  chartFrontier.setOption(
    {
      animationDuration: 320,
      backgroundColor: "transparent",
      grid: { left: 62, right: 32, top: 26, bottom: 52 },
      tooltip: {
        trigger: "item",
        backgroundColor: tk.surface,
        borderColor: tk.borderStrong,
        borderWidth: 1,
        padding: [10, 12],
        textStyle: { color: tk.text, fontSize: 12 },
        formatter: (params) => {
          const m = params.data && params.data.model;
          if (!m) return "";
          const isPar = paretoSet.has(m.id);
          const wasPar = baseParetoSet.has(m.id);
          const refusalBlock =
            state.refusalEnabled && m.score_delta < 0
              ? `<div style="margin-bottom:7px;padding:5px 8px;border-left:2px solid ${tk.refusal};background:${tk.surface2};font-size:11px;">
                  <strong>Refusal Penalty:</strong> ${fmtNum(m.base_score)} → <strong>${fmtNum(m.dynamic_score)}</strong> (${m.score_delta}) · ${fmtNum(m.active_refusal_pct)}% refusal
                  ${m.ml_refusal_reason && state.refusalMode !== "speech" ? `<div style="color:${tk.muted};margin-top:2px;font-size:10.5px">${escapeHtml(m.ml_refusal_reason)}</div>` : ""}
                </div>`
              : "";

          const subBlock =
            m.sub_plans && m.sub_plans.length
              ? `<div style="margin-bottom:7px;padding:5px 8px;background:${tk.surface2};font-size:11px;">
                  <div style="color:${tk.muted};font-size:10px;margin-bottom:2px">SUBSCRIPTION PLANS</div>
                  ${m.sub_plans
                    .map(
                      (pl) =>
                        `<div style="display:flex;justify-content:space-between;gap:10px;font-family:var(--bench-font-mono)">
                          <span>${escapeHtml(pl.plan)}</span>
                          <span>${pl.price === 0 ? "Free" : "$" + pl.price + "/mo"} · ${pl.multiplier}×</span>
                        </div>`
                    )
                    .join("")}
                </div>`
              : "";

          const benchLines = state.data.benchmarks
            .filter((b) => m.raw_scores[b.id] !== undefined)
            .map((b) => {
              const raw = m.raw_scores[b.id];
              const al = m.aligned_scores[b.id];
              const costStr = m.eval_costs && m.eval_costs[b.id] ? ` · $${fmtNum(m.eval_costs[b.id])}` : "";
              return `<div style="display:flex;justify-content:space-between;gap:14px;font-family:var(--bench-font-mono);font-size:11px;">
                <span style="color:${tk.muted}">${b.short}</span>
                <span>${fmtNum(raw)}${b.unit === "%" ? "%" : ""} <span style="color:${tk.muted}">(${Math.round(al)}/100${costStr})</span></span>
              </div>`;
            })
            .join("");

          const badge = isPar
            ? `<span style="color:${state.refusalEnabled ? tk.refusal : tk.pareto};font-size:11px;font-weight:700">★ ${state.refusalEnabled && !wasPar ? "New Pareto" : "Pareto"}</span>`
            : state.refusalEnabled && wasPar
            ? `<span style="color:${tk.danger};font-size:11px;font-weight:700">↓ Dropped off Pareto</span>`
            : "";

          return `<div style="min-width:255px;max-width:350px;white-space:normal">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:4px;">
              <strong style="font-size:13px;font-family:Georgia,serif">${escapeHtml(m.name)}</strong>
              ${badge}
            </div>
            <div style="font-size:11px;color:${tk.muted};margin-bottom:8px;">
              ${escapeHtml(m.provider)} · ${m.coverage}/${totalBenches} benchmarks${m.output_speed ? ` · ${Math.round(m.output_speed)} tok/s` : ""}
            </div>
            ${refusalBlock}
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;padding:6px 8px;background:${tk.surface2};margin-bottom:8px;font-family:var(--bench-font-mono);font-size:11.5px;">
              <div><div style="color:${tk.muted};font-size:10px">SCORE</div><strong>${fmtNum(m.dynamic_score)}</strong></div>
              <div><div style="color:${tk.muted};font-size:10px">API 3:1 / 1M</div><strong>${m.blended_price != null ? "$" + fmtNum(m.blended_price) : "—"}</strong></div>
              <div><div style="color:${tk.muted};font-size:10px">RUN COST IDX</div><strong>${m.effective_cost_index != null ? fmtNum(m.effective_cost_index) + "×" : "—"}</strong></div>
              <div><div style="color:${tk.muted};font-size:10px">ML / SPEECH REF</div><strong>${m.ml_refusal_pct}% / ${m.speech_denial_pct != null ? fmtNum(m.speech_denial_pct) + "%" : "—"}</strong></div>
            </div>
            ${subBlock}
            ${benchLines}
          </div>`;
        },
      },
      xAxis: {
        type: state.xScale,
        name: xMeta.label,
        nameLocation: "middle",
        nameGap: 32,
        nameTextStyle: { color: tk.muted, fontSize: 12, fontWeight: 550 },
        axisLine: { lineStyle: { color: tk.borderStrong } },
        axisLabel: {
          color: tk.muted,
          fontSize: 11,
          formatter: (v) => {
            if (state.xScale === "log" && xMeta.allowZero && v <= 0.51) return "Free";
            return xMeta.fmt(v);
          },
        },
        splitLine: { lineStyle: { color: tk.border, opacity: 0.75, type: "dashed" } },
        scale: state.xScale === "log",
        min: state.xScale === "value" && xMeta.allowZero ? 0 : undefined,
      },
      yAxis: {
        type: "value",
        name: yLabel,
        nameLocation: "middle",
        nameGap: 44,
        nameTextStyle: { color: tk.muted, fontSize: 12, fontWeight: 550 },
        axisLine: { lineStyle: { color: tk.borderStrong } },
        axisLabel: { color: tk.muted, fontSize: 11 },
        splitLine: { lineStyle: { color: tk.border, opacity: 0.75, type: "dashed" } },
        scale: true,
      },
      dataZoom: [
        { type: "inside", xAxisIndex: 0, filterMode: "none" },
        { type: "inside", yAxisIndex: 0, filterMode: "none" },
      ],
      series,
    },
    true
  );
}

function renderSubscriptionsChart(allModels) {
  const tk = themeTokens();
  const subs = state.data.subscriptions || {};
  const byId = new Map(allModels.map((m) => [m.id, m]));

  const planRows = [];
  for (const [prov, pdata] of Object.entries(subs)) {
    for (const pl of pdata.plans || []) {
      const unlocked = (pl.models || [])
        .map((mid) => byId.get(mid))
        .filter((m) => m && m.dynamic_score !== null && m.coverage >= 2);
      if (!unlocked.length) continue;

      const bestAdj = [...unlocked].sort((a, b) => b.dynamic_score - a.dynamic_score)[0];
      const bestBase = [...unlocked].sort((a, b) => (b.base_score || 0) - (a.base_score || 0))[0];
      const per1x = pl.price === 0 ? 0 : Number((pl.price / Math.max(pl.multiplier, 0.1)).toFixed(2));
      planRows.push({
        key: `${prov}:${pl.name}`,
        provider: prov,
        plan: pl.name,
        price: pl.price,
        multiplier: pl.multiplier,
        per1x,
        notes: pl.notes || "",
        bestModel: bestAdj,
        score: bestAdj.dynamic_score,
        baseScore: bestBase.base_score,
        delta: Number((bestAdj.dynamic_score - bestBase.base_score).toFixed(2)),
      });
    }
  }

  const filteredPlans = planRows.filter((r) => {
    if (state.subBudget === "25") return r.price <= 25;
    if (state.subBudget === "100") return r.price >= 50 && r.price <= 120;
    if (state.subBudget === "200") return r.price >= 150 && r.price <= 250;
    return true;
  });

  const xKey = state.subMetric === "per_1x" ? "per1x" : "price";
  const xLabel =
    state.subMetric === "per_1x"
      ? "Normalized Monthly Cost per 1× Usage ($ / mo per 1×, log scale)"
      : "Raw Monthly Subscription Price ($ / month, log scale)";

  document.getElementById("sub-title").textContent =
    (state.subMetric === "per_1x"
      ? "Subscription Pareto Curve — Capability vs. Normalized Cost ($/1× Usage)"
      : "Subscription Pareto Curve — Capability vs. Monthly Plan Price ($/mo)") +
    (state.refusalEnabled ? " [Refusal-Adjusted]" : "");

  const subPlotX = (v) => (v <= 0 ? 1 : v);

  function calcPlanPareto(rows, sKey) {
    const sorted = [...rows].sort((a, b) => a[xKey] - b[xKey] || b[sKey] - a[sKey]);
    const out = [];
    let best = -Infinity;
    for (const r of sorted) {
      if (r[sKey] > best) {
        out.push(r);
        best = r[sKey];
      }
    }
    return out;
  }

  const basePareto = calcPlanPareto(filteredPlans, "baseScore");
  const adjPareto = calcPlanPareto(filteredPlans, "score");
  const adjParetoSet = new Set(adjPareto.map((r) => r.key));
  const droppedKeys = new Set(
    state.refusalEnabled ? basePareto.filter((r) => !adjParetoSet.has(r.key)).map((r) => r.key) : []
  );

  const series = [];

  if (state.refusalEnabled && basePareto.length >= 2) {
    series.push({
      name: "Original Sub Pareto",
      type: "line",
      data: basePareto.map((r) => [subPlotX(r[xKey]), r.baseScore]),
      symbol: "circle",
      symbolSize: 4,
      itemStyle: { color: tk.muted, opacity: 0.45 },
      lineStyle: { color: tk.muted, width: 1.5, type: "dotted", opacity: 0.7 },
      silent: true,
      z: 1,
    });

    const dropLines = [];
    for (const r of filteredPlans) {
      if (r.baseScore - r.score >= 1.5) {
        const px = subPlotX(r[xKey]);
        dropLines.push([{ coord: [px, r.baseScore] }, { coord: [px, r.score] }]);
      }
    }
    if (dropLines.length) {
      series.push({
        name: "Refusal Drop",
        type: "scatter",
        data: [],
        silent: true,
        z: 2,
        markLine: {
          silent: true,
          symbol: ["circle", "arrow"],
          symbolSize: [4, 7],
          lineStyle: { color: tk.refusal, width: 1.4, type: "dashed", opacity: 0.65 },
          label: { show: false },
          data: dropLines,
        },
      });
    }
  }

  if (adjPareto.length >= 2) {
    const curveCol = state.refusalEnabled ? tk.refusal : tk.pareto;
    series.push({
      name: state.refusalEnabled ? "New Sub Pareto (Refusal-Adj)" : "Subscription Pareto Frontier",
      type: "line",
      data: adjPareto.map((r) => [subPlotX(r[xKey]), r.score]),
      symbol: "none",
      smooth: false,
      lineStyle: {
        color: curveCol,
        width: state.refusalEnabled ? 2.5 : 2.2,
        type: state.refusalEnabled ? "solid" : "dashed",
      },
      areaStyle: {
        color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
          {
            offset: 0,
            color: state.refusalEnabled
              ? tk.dark
                ? "rgba(232, 168, 72, 0.13)"
                : "rgba(180, 83, 9, 0.09)"
              : tk.dark
              ? "rgba(155, 216, 196, 0.12)"
              : "rgba(17, 99, 84, 0.08)",
          },
          { offset: 1, color: "rgba(17, 99, 84, 0.0)" },
        ]),
      },
      silent: true,
      z: 2,
    });
  }

  const byProv = new Map();
  for (const r of filteredPlans) {
    if (!byProv.has(r.provider)) byProv.set(r.provider, []);
    byProv.get(r.provider).push(r);
  }

  for (const [prov, items] of byProv.entries()) {
    const col = providerColor(prov);
    series.push({
      name: prov,
      type: "scatter",
      z: 4,
      labelLayout: { hideOverlap: true },
      data: items.map((r) => {
        const isPar = adjParetoSet.has(r.key);
        const isDrop = droppedKeys.has(r.key);
        const borderCol = isPar
          ? state.refusalEnabled
            ? tk.refusal
            : tk.pareto
          : isDrop
          ? tk.danger
          : "transparent";
        return {
          value: [subPlotX(r[xKey]), r.score],
          planRow: r,
          symbolSize: isPar ? 13 : isDrop ? 11 : 9,
          itemStyle: {
            color: col,
            opacity: isPar ? 0.96 : isDrop ? 0.88 : 0.72,
            borderColor: borderCol,
            borderWidth: isPar || isDrop ? 2 : 0,
          },
          label: {
            show: isPar || isDrop,
            formatter: `${r.plan} (${r.multiplier}×)`,
            position: isDrop ? "bottom" : "top",
            distance: 6,
            fontSize: 10.5,
            color: isDrop ? tk.refusal : tk.text,
            fontWeight: isPar ? 600 : 450,
          },
        };
      }),
      emphasis: { scale: 1.35 },
    });
  }

  chartSubscriptions.setOption(
    {
      animationDuration: 280,
      backgroundColor: "transparent",
      grid: { left: 56, right: 26, top: 24, bottom: 48 },
      tooltip: {
        trigger: "item",
        backgroundColor: tk.surface,
        borderColor: tk.borderStrong,
        borderWidth: 1,
        padding: [10, 12],
        textStyle: { color: tk.text, fontSize: 12 },
        formatter: (p) => {
          const r = p.data && p.data.planRow;
          if (!r) return "";
          const isPar = adjParetoSet.has(r.key);
          const priceTxt = r.price === 0 ? "Free ($0/mo)" : `$${r.price}/mo`;
          const effTxt = r.price === 0 ? "Free" : `$${fmtNum(r.per1x)} / 1× usage`;
          const dropTxt =
            state.refusalEnabled && r.delta < -0.05
              ? ` <span style="color:${tk.refusal}">(${r.delta.toFixed(1)} from ${fmtNum(r.baseScore)})</span>`
              : "";
          return `<div style="max-width:300px;white-space:normal">
            <div style="display:flex;justify-content:space-between;gap:10px;align-items:center">
              <strong style="font-size:13px;font-family:Georgia,serif">${escapeHtml(r.plan)}</strong>
              ${isPar ? `<span style="color:${state.refusalEnabled ? tk.refusal : tk.pareto};font-size:11px;font-weight:700">★ Pareto</span>` : ""}
            </div>
            <div style="font-size:11px;color:${tk.muted};margin-bottom:6px">${escapeHtml(r.provider)}</div>
            <div style="margin:6px 0;padding:6px 8px;background:${tk.surface2};font-family:var(--bench-font-mono);font-size:11.5px;">
              <div>Monthly: <strong>${priceTxt}</strong> · Quota: <strong>${r.multiplier}×</strong></div>
              <div>Normalized: <strong>${effTxt}</strong></div>
              <div>Top Model: <strong>${escapeHtml(r.bestModel.name)}</strong> (${fmtNum(r.score)}${dropTxt})</div>
            </div>
            <div style="font-size:11px;color:${tk.muted}">${escapeHtml(r.notes)}</div>
          </div>`;
        },
      },
      xAxis: {
        type: "log",
        name: xLabel,
        nameLocation: "middle",
        nameGap: 30,
        nameTextStyle: { color: tk.muted, fontSize: 11.5 },
        axisLine: { lineStyle: { color: tk.borderStrong } },
        axisLabel: {
          color: tk.muted,
          fontSize: 11,
          formatter: (v) => (v <= 1.01 ? "Free" : `$${fmtNum(v)}`),
        },
        splitLine: { lineStyle: { color: tk.border, opacity: 0.75, type: "dashed" } },
        min: 1,
      },
      yAxis: {
        type: "value",
        name: state.refusalEnabled ? "Best Unlocked Score [Refusal-Adj]" : "Best Unlocked Model Score",
        nameLocation: "middle",
        nameGap: 40,
        nameTextStyle: { color: tk.muted, fontSize: 11.5 },
        axisLine: { lineStyle: { color: tk.borderStrong } },
        axisLabel: { color: tk.muted, fontSize: 11 },
        splitLine: { lineStyle: { color: tk.border, opacity: 0.75, type: "dashed" } },
        scale: true,
      },
      dataZoom: [
        { type: "inside", xAxisIndex: 0, filterMode: "none" },
        { type: "inside", yAxisIndex: 0, filterMode: "none" },
      ],
      series,
    },
    true
  );

  const tbody = document.getElementById("sub-rank-body");
  if (tbody) {
    const ranked = [...filteredPlans].sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a[xKey] - b[xKey];
    });
    tbody.innerHTML = ranked
      .map((r) => {
        const isPar = adjParetoSet.has(r.key);
        const star = isPar
          ? `<span class="pareto-star" style="color:${state.refusalEnabled ? "var(--bench-refusal)" : "var(--bench-pareto)"}" title="On Subscription Pareto Frontier">★</span>`
          : "";
        const deltaHtml =
          state.refusalEnabled && r.delta < -0.05
            ? `<span class="delta-drop">${r.delta.toFixed(0)}</span>`
            : "";
        return `<tr data-model="${r.bestModel.id}">
          <td class="col-left">
            <span class="model-cell">
              <span class="chip-dot" style="background:${providerColor(r.provider)}"></span>
              <span>${escapeHtml(r.plan)} ${star}<span class="sub-plan-meta">${escapeHtml(r.provider)} · ${r.multiplier}× quota</span></span>
            </span>
          </td>
          <td class="col-left" style="color:var(--text-color-light)">${escapeHtml(r.bestModel.name)}</td>
          <td><strong>${fmtNum(r.score)}</strong>${deltaHtml}</td>
          <td>${r.price === 0 ? "Free" : "$" + fmtNum(r.price)}</td>
          <td><strong>${r.price === 0 ? "Free" : "$" + fmtNum(r.per1x)}</strong></td>
        </tr>`;
      })
      .join("");

    tbody.querySelectorAll("tr[data-model]").forEach((tr) => {
      tr.addEventListener("click", () => togglePin(tr.getAttribute("data-model")));
    });
  }
}

function renderProfileChart(allModels) {
  const tk = themeTokens();
  const byId = new Map(allModels.map((m) => [m.id, m]));
  const picked = state.pinnedIds.map((id) => byId.get(id)).filter(Boolean);
  const benches = state.data.benchmarks;

  const palette = tk.dark
    ? ["#9bd8c4", "#e8a848", "#6ea8fe", "#e88b72"]
    : ["#116354", "#b45309", "#2563eb", "#c2593f"];

  const series = picked.map((m, idx) => ({
    name: m.name,
    type: "bar",
    barMaxWidth: 16,
    itemStyle: {
      color: palette[idx % palette.length],
      borderRadius: [2, 2, 0, 0],
    },
    data: benches.map((b) => {
      const al = m.aligned_scores[b.id];
      const raw = m.raw_scores[b.id];
      return {
        value: al !== undefined ? al : null,
        raw,
        unit: b.unit,
        cost: m.eval_costs ? m.eval_costs[b.id] : null,
      };
    }),
  }));

  chartProfile.setOption(
    {
      animationDuration: 260,
      backgroundColor: "transparent",
      legend: { top: 6, textStyle: { color: tk.text, fontSize: 11.5 } },
      grid: { left: 44, right: 16, top: 40, bottom: 62 },
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        backgroundColor: tk.surface,
        borderColor: tk.borderStrong,
        textStyle: { color: tk.text, fontSize: 11.5 },
        formatter: (items) => {
          if (!items || !items.length) return "";
          const header = `<strong style="display:block;margin-bottom:4px;font-family:Georgia,serif">${items[0].axisValue}</strong>`;
          return (
            header +
            items
              .map((it) => {
                const d = it.data || {};
                if (d.value === null || d.value === undefined) {
                  return `<div style="color:${tk.muted}">${it.marker} ${escapeHtml(it.seriesName)}: n/a</div>`;
                }
                const rawTxt = `${fmtNum(d.raw)}${d.unit === "%" ? "%" : d.unit === "/10" ? "/10" : ""}`;
                const costTxt = d.cost ? ` · $${fmtNum(d.cost)}` : "";
                return `<div>${it.marker} ${escapeHtml(it.seriesName)}: <strong>${Math.round(d.value)}</strong>/100 <span style="color:${tk.muted}">(${rawTxt}${costTxt})</span></div>`;
              })
              .join("")
          );
        },
      },
      xAxis: {
        type: "category",
        data: benches.map((b) => b.short),
        axisLine: { lineStyle: { color: tk.borderStrong } },
        axisLabel: { color: tk.muted, fontSize: 10.5, rotate: 30 },
      },
      yAxis: {
        type: "value",
        min: 0,
        max: 100,
        axisLabel: { color: tk.muted, fontSize: 11 },
        splitLine: { lineStyle: { color: tk.border, opacity: 0.75, type: "dashed" } },
      },
      series,
    },
    true
  );
}

function renderBurnChart(filtered) {
  const tk = themeTokens();
  const pts = filtered.filter(
    (m) =>
      m.blended_price !== null &&
      m.blended_price > 0 &&
      m.effective_cost_index !== null &&
      m.effective_cost_index > 0
  );

  const pinnedSet = new Set(state.pinnedIds);
  const ratios = pts.map((m) => m.effective_cost_index / m.blended_price).sort((a, b) => a - b);
  const medRatio = ratios.length ? ratios[Math.floor(ratios.length / 2)] : 0.35;
  const minP = pts.length ? Math.min(...pts.map((m) => m.blended_price)) : 0.1;
  const maxP = pts.length ? Math.max(...pts.map((m) => m.blended_price)) : 20;

  const withBurn = pts.map((m) => ({
    ...m,
    burn: m.effective_cost_index / (m.blended_price * medRatio),
  }));
  const sortedBurn = [...withBurn].sort((a, b) => b.burn - a.burn);
  const notable = new Set([
    ...sortedBurn.slice(0, 4).map((m) => m.id),
    ...sortedBurn.slice(-3).map((m) => m.id),
    ...state.pinnedIds,
  ]);

  chartBurn.setOption(
    {
      animationDuration: 260,
      backgroundColor: "transparent",
      grid: { left: 56, right: 24, top: 24, bottom: 48 },
      tooltip: {
        trigger: "item",
        backgroundColor: tk.surface,
        borderColor: tk.borderStrong,
        textStyle: { color: tk.text, fontSize: 12 },
        formatter: (p) => {
          const m = p.data && p.data.model;
          if (!m) return "";
          const burnStr = m.burn >= 1.25 ? "High token burn" : m.burn <= 0.75 ? "Token-efficient" : "Typical token usage";
          return `<div>
            <strong style="font-family:Georgia,serif">${escapeHtml(m.name)}</strong> <span style="color:${tk.muted}">(${escapeHtml(m.provider)})</span><br/>
            API Blended Price: <strong>$${fmtNum(m.blended_price)}/1M</strong><br/>
            Effective Run Cost: <strong>${fmtNum(m.effective_cost_index)}×</strong> median<br/>
            Token Burn Factor: <strong>${m.burn.toFixed(2)}×</strong> (${burnStr})
          </div>`;
        },
      },
      xAxis: {
        type: "log",
        name: "API Blended Price ($/1M tok)",
        nameLocation: "middle",
        nameGap: 30,
        nameTextStyle: { color: tk.muted, fontSize: 11.5 },
        axisLine: { lineStyle: { color: tk.borderStrong } },
        axisLabel: { color: tk.muted, fontSize: 10.5, formatter: (v) => `$${fmtNum(v)}` },
        splitLine: { lineStyle: { color: tk.border, opacity: 0.75, type: "dashed" } },
        scale: true,
      },
      yAxis: {
        type: "log",
        name: "Actual Run Cost (× median)",
        nameLocation: "middle",
        nameGap: 38,
        nameTextStyle: { color: tk.muted, fontSize: 11.5 },
        axisLine: { lineStyle: { color: tk.borderStrong } },
        axisLabel: { color: tk.muted, fontSize: 10.5, formatter: (v) => `${fmtNum(v)}×` },
        splitLine: { lineStyle: { color: tk.border, opacity: 0.75, type: "dashed" } },
        scale: true,
      },
      series: [
        {
          type: "line",
          silent: true,
          symbol: "none",
          lineStyle: { color: tk.muted, width: 1.2, type: "dotted", opacity: 0.75 },
          data: [
            [minP, minP * medRatio],
            [maxP, maxP * medRatio],
          ],
          z: 1,
        },
        {
          type: "scatter",
          z: 3,
          data: withBurn.map((m) => ({
            value: [m.blended_price, m.effective_cost_index],
            model: m,
            symbolSize: pinnedSet.has(m.id) ? 14 : 9.5,
            itemStyle: {
              color: providerColor(m.provider),
              opacity: pinnedSet.has(m.id) ? 1 : 0.8,
              borderColor: pinnedSet.has(m.id) ? tk.text : "transparent",
              borderWidth: pinnedSet.has(m.id) ? 2 : 0,
            },
            label: {
              show: notable.has(m.id),
              formatter: m.name,
              position: "top",
              fontSize: 10,
              color: tk.muted,
            },
          })),
        },
      ],
    },
    true
  );
}

function scoreTint(aligned) {
  if (aligned === undefined || aligned === null) return "";
  const dark = currentTheme() === "dark";
  if (aligned >= 85) return dark ? "background:rgba(155,216,196,0.20);" : "background:rgba(17,99,84,0.16);";
  if (aligned >= 75) return dark ? "background:rgba(110,168,254,0.18);" : "background:rgba(37,99,235,0.12);";
  if (aligned >= 60) return dark ? "background:rgba(170,183,175,0.12);" : "background:rgba(83,94,89,0.10);";
  return dark ? "background:rgba(240,128,128,0.14);" : "background:rgba(180,35,24,0.10);";
}

function renderTable(filtered, paretoSet) {
  const benches = state.data.benchmarks;
  const totalBenches = benches.length;
  const head = document.getElementById("table-head");
  const body = document.getElementById("table-body");
  document.getElementById("table-count").textContent = `${filtered.length}`;

  const refLabel =
    state.refusalMode === "ml" ? "ML Ref %" : state.refusalMode === "speech" ? "Speech Ref %" : "Comb Ref %";

  const cols = [
    { key: "rank", label: "#", left: true, sortable: false },
    { key: "name", label: "Model", left: true, sortable: true },
    { key: "provider", label: "Provider", left: true, sortable: true },
    { key: "score", label: state.refusalEnabled ? "Adj. Score" : "Composite", sortable: true },
    { key: "refusal", label: refLabel, sortable: true },
    { key: "sub_entry_price", label: "Sub Entry", sortable: true },
    { key: "blended_price", label: "$/1M (3:1)", sortable: true },
    { key: "effective_cost_index", label: "Run Cost", sortable: true },
    { key: "output_speed", label: "Tok/s", sortable: true },
    { key: "coverage", label: "Cov", sortable: true },
    ...benches.map((b) => ({ key: `b_${b.id}`, label: b.short, sortable: true, bench: b })),
  ];

  head.innerHTML =
    "<tr>" +
    cols
      .map((c) => {
        const isSorted = state.sortKey === c.key;
        const arrow = isSorted ? (state.sortDir === "asc" ? " ▲" : " ▼") : "";
        return `<th class="${c.left ? "col-left" : ""} ${isSorted ? "sorted" : ""}" data-sort="${c.sortable ? c.key : ""}">${escapeHtml(c.label)}${arrow}</th>`;
      })
      .join("") +
    "</tr>";

  head.querySelectorAll("th[data-sort]").forEach((th) => {
    const k = th.getAttribute("data-sort");
    if (!k) return;
    th.addEventListener("click", () => {
      if (state.sortKey === k) {
        state.sortDir = state.sortDir === "desc" ? "asc" : "desc";
      } else {
        state.sortKey = k;
        state.sortDir =
          k === "blended_price" || k === "effective_cost_index" || k === "sub_entry_price" || k === "name" || k === "provider" || k === "refusal"
            ? "asc"
            : "desc";
      }
      renderAll();
    });
  });

  const getSortVal = (m, k) => {
    if (k === "name") return m.name.toLowerCase();
    if (k === "provider") return m.provider.toLowerCase();
    if (k === "score") return m.dynamic_score;
    if (k === "refusal") return m.active_refusal_pct;
    if (k === "sub_entry_price") return m.sub_entry_price;
    if (k === "blended_price") return m.blended_price;
    if (k === "effective_cost_index") return m.effective_cost_index;
    if (k === "output_speed") return m.output_speed;
    if (k === "coverage") return m.coverage;
    if (k.startsWith("b_")) return m.raw_scores[k.slice(2)] ?? null;
    return null;
  };

  const sorted = [...filtered].sort((a, b) => {
    const va = getSortVal(a, state.sortKey);
    const vb = getSortVal(b, state.sortKey);
    if (va === null || va === undefined) return 1;
    if (vb === null || vb === undefined) return -1;
    if (va < vb) return state.sortDir === "asc" ? -1 : 1;
    if (va > vb) return state.sortDir === "asc" ? 1 : -1;
    return (b.dynamic_score || 0) - (a.dynamic_score || 0);
  });

  const pinnedSet = new Set(state.pinnedIds);
  body.innerHTML = sorted
    .map((m, idx) => {
      const isPar = paretoSet.has(m.id);
      const isPin = pinnedSet.has(m.id);
      const refVal = m.active_refusal_pct;
      const refCls = refVal >= 30 ? "refusal-high" : refVal >= 15 ? "refusal-mid" : "";
      const refHtml =
        refVal === null || refVal === undefined
          ? `<span class="na">—</span>`
          : `<span class="${refCls}" title="${escapeHtml(m.ml_refusal_reason || "")}">${fmtNum(refVal)}%</span>`;

      const subTitle = (m.sub_plans || [])
        .map((pl) => `${pl.plan}: ${pl.price === 0 ? "Free" : "$" + pl.price + "/mo"} (${pl.multiplier}×)`)
        .join(" | ");
      const subHtml =
        m.sub_entry_price === null || m.sub_entry_price === undefined
          ? `<span class="na">—</span>`
          : `<span title="${escapeHtml(subTitle)}">${m.sub_entry_price === 0 ? "Free" : "$" + fmtNum(m.sub_entry_price) + "/mo"}</span>`;

      const deltaHtml =
        state.refusalEnabled && m.score_delta < -0.05
          ? `<span class="delta-drop">${m.score_delta.toFixed(1)}</span>`
          : "";

      const benchCells = benches
        .map((b) => {
          const raw = m.raw_scores[b.id];
          const al = m.aligned_scores[b.id];
          if (raw === undefined || raw === null) return `<td class="na">—</td>`;
          const unit = b.unit === "%" ? "%" : "";
          return `<td><span class="score-cell" style="${scoreTint(al)}" title="Aligned: ${al}/100">${fmtNum(raw)}${unit}</span></td>`;
        })
        .join("");

      return `<tr data-id="${m.id}" class="${isPin ? "pinned-row" : ""}">
        <td class="col-left">${idx + 1}</td>
        <td class="col-left">
          <span class="model-cell">
            <span class="chip-dot" style="background:${providerColor(m.provider)}"></span>
            ${escapeHtml(m.name)}
            ${isPar ? `<span class="pareto-star" style="color:${state.refusalEnabled ? "var(--bench-refusal)" : "var(--bench-pareto)"}" title="On Pareto frontier">★</span>` : ""}
          </span>
        </td>
        <td class="col-left" style="color:var(--text-color-light)">${escapeHtml(m.provider)}</td>
        <td><strong>${fmtNum(m.dynamic_score)}</strong>${deltaHtml}</td>
        <td>${refHtml}</td>
        <td>${subHtml}</td>
        <td>${m.blended_price != null ? "$" + fmtNum(m.blended_price) : `<span class="na">—</span>`}</td>
        <td>${m.effective_cost_index != null ? fmtNum(m.effective_cost_index) + "×" : `<span class="na">—</span>`}</td>
        <td>${m.output_speed != null ? Math.round(m.output_speed) : `<span class="na">—</span>`}</td>
        <td>${m.coverage}/${totalBenches}</td>
        ${benchCells}
      </tr>`;
    })
    .join("");

  body.querySelectorAll("tr[data-id]").forEach((tr) => {
    tr.addEventListener("click", () => togglePin(tr.getAttribute("data-id")));
  });
}

function togglePin(id) {
  state.autoCompare = false;
  if (state.pinnedIds.includes(id)) {
    state.pinnedIds = state.pinnedIds.filter((x) => x !== id);
  } else {
    state.pinnedIds = [...state.pinnedIds.slice(-3), id];
  }
  renderAll();
}

function renderMethodology() {
  const dedup = state.data.deduplication;
  const el = document.getElementById("method-body");
  el.innerHTML = `
    <div class="method-card">
      <h3>Zero Double Counting (13 Benchmarks)</h3>
      <p><strong>Epoch AI</strong> is recomputed from its raw CSV excluding <code>${dedup.epoch_excluded.join(", ")}</code> (${dedup.epoch_unique_count} unique benchmarks kept). <strong>Artificial Analysis</strong> uses only its ${dedup.aa_unique_used.length} unique evaluations and excludes <code>${dedup.aa_excluded.join(", ")}</code>. <strong>PreTrainBench</strong> and <strong>KernelBench</strong> are disjoint ML &amp; GPU engineering suites.</p>
    </div>
    <div class="method-card">
      <h3>Subscription Tiers &amp; Usage Multipliers</h3>
      <p>Consumer and developer monthly plans map each model to its entry subscription cost and compute effective <strong>$/mo per 1× base usage</strong> across scaled tiers (1×, 5×, 10×, 20×).</p>
    </div>
    <div class="method-card">
      <h3>Proportional Refusal Penalty</h3>
      <p>Enabled by default: scores scale by <code>score × (1 − multiplier × refusal%)</code> and a <strong>refusal-adjusted Pareto frontier</strong> is drawn alongside the dotted unpenalized frontier. ML / AI-R&amp;D refusal percentages combine Vals RSI measured refusals, live Artificial Analysis <code>Default Fallback</code> flags, and curated overrides.</p>
    </div>
    <div class="method-card">
      <h3>Missing-Data-Fair Alignment (ALS)</h3>
      <p>Alternating Least Squares fits <code>raw ≈ α + β·θ</code> across overlapping models, projecting every benchmark's native scale onto a shared 0–100 capability scale so partial coverage doesn't skew rankings.</p>
    </div>
  `;
}

function buildDynamicControls() {
  const ySel = document.getElementById("y-axis-select");
  ySel.innerHTML = `<option value="composite">Composite Capability (0–100)</option>`;
  for (const b of state.data.benchmarks) {
    const opt = document.createElement("option");
    opt.value = b.id;
    opt.textContent = `${b.name} (${b.unit})`;
    ySel.appendChild(opt);
  }

  const wGrid = document.getElementById("weights-grid");
  wGrid.innerHTML = "";
  for (const b of state.data.benchmarks) {
    const w = state.weights[b.id] ?? b.default_weight ?? 1.0;
    state.weights[b.id] = w;
    const item = document.createElement("div");
    item.className = "weight-item";
    item.innerHTML = `
      <div class="weight-head">
        <a href="${b.url}" target="_blank" rel="noopener">${escapeHtml(b.short)}</a>
        <span class="weight-val" id="wval-${b.id}">${w.toFixed(2)}×</span>
      </div>
      <input type="range" min="0" max="3" step="0.25" value="${w}" data-bench="${b.id}" />
    `;
    wGrid.appendChild(item);
  }
  wGrid.querySelectorAll("input[data-bench]").forEach((inp) => {
    inp.addEventListener("input", () => {
      const bid = inp.getAttribute("data-bench");
      const val = parseFloat(inp.value);
      state.weights[bid] = val;
      document.getElementById(`wval-${bid}`).textContent = `${val.toFixed(2)}×`;
      renderAll();
    });
  });
}

function renderAll() {
  if (!state.data) return;
  const { all, filtered, pareto, paretoSet, basePareto, baseParetoSet } = getFilteredModels();
  if (state.autoCompare || state.pinnedIds.length === 0) {
    state.pinnedIds = pickDefaultCompare(pareto, filtered);
  }
  renderRefusalStatus(pareto, basePareto, paretoSet, baseParetoSet);
  renderKPIs(filtered, pareto);
  renderPinnedBar(all);
  renderFrontierChart(filtered, pareto, paretoSet, basePareto, baseParetoSet);
  renderSubscriptionsChart(all);
  renderProfileChart(all);
  renderBurnChart(filtered);
  renderTable(filtered, paretoSet);
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function wireEvents() {
  document.getElementById("x-axis-select").addEventListener("change", (e) => {
    state.xAxis = e.target.value;
    state.xScale = X_AXIS_META[state.xAxis].defaultScale || "log";
    document.querySelectorAll("#x-scale-toggle .seg").forEach((b) =>
      b.classList.toggle("active", b.getAttribute("data-scale") === state.xScale)
    );
    renderAll();
  });

  document.getElementById("y-axis-select").addEventListener("change", (e) => {
    state.yAxis = e.target.value;
    renderAll();
  });

  document.querySelectorAll("#x-scale-toggle .seg").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.xScale = btn.getAttribute("data-scale");
      document.querySelectorAll("#x-scale-toggle .seg").forEach((b) => b.classList.toggle("active", b === btn));
      renderAll();
    });
  });

  document.querySelectorAll("#sub-metric-toggle .seg").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.subMetric = btn.getAttribute("data-submetric");
      document.querySelectorAll("#sub-metric-toggle .seg").forEach((b) => b.classList.toggle("active", b === btn));
      renderAll();
    });
  });

  document.querySelectorAll("#sub-budget-toggle .seg").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.subBudget = btn.getAttribute("data-budget");
      document.querySelectorAll("#sub-budget-toggle .seg").forEach((b) => b.classList.toggle("active", b === btn));
      renderAll();
    });
  });

  document.getElementById("min-cov-range").addEventListener("input", (e) => {
    state.minCoverage = parseInt(e.target.value, 10);
    document.getElementById("min-cov-val").textContent = String(state.minCoverage);
    renderAll();
  });

  document.getElementById("chk-refusal-penalty").addEventListener("change", (e) => {
    state.refusalEnabled = e.target.checked;
    renderAll();
  });

  document.getElementById("refusal-mode-select").addEventListener("change", (e) => {
    state.refusalMode = e.target.value;
    if (!state.refusalEnabled) {
      state.refusalEnabled = true;
      document.getElementById("chk-refusal-penalty").checked = true;
    }
    renderAll();
  });

  document.getElementById("refusal-strength-range").addEventListener("input", (e) => {
    state.refusalStrength = parseFloat(e.target.value);
    document.getElementById("refusal-strength-val").textContent = `${state.refusalStrength.toFixed(2)}×`;
    if (!state.refusalEnabled) {
      state.refusalEnabled = true;
      document.getElementById("chk-refusal-penalty").checked = true;
    }
    renderAll();
  });

  document.getElementById("btn-weights-toggle").addEventListener("click", (e) => {
    const drawer = document.getElementById("weights-drawer");
    const hidden = drawer.classList.toggle("hidden");
    e.target.textContent = hidden ? "Tune Weights ▾" : "Tune Weights ▴";
  });

  document.getElementById("chk-show-labels").addEventListener("change", (e) => {
    state.showLabels = e.target.checked;
    renderAll();
  });

  document.getElementById("btn-reset-compare").addEventListener("click", () => {
    state.autoCompare = true;
    renderAll();
  });

  // Sync ECharts palette whenever the shared site theme toggle switches light/dark
  const observer = new MutationObserver(() => {
    renderAll();
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

  window.addEventListener("resize", () => {
    chartFrontier && chartFrontier.resize();
    chartSubscriptions && chartSubscriptions.resize();
    chartProfile && chartProfile.resize();
    chartBurn && chartBurn.resize();
  });
}

async function loadData() {
  const res = await fetch(DATA_SOURCE);
  if (!res.ok) throw new Error(`Failed to load ${DATA_SOURCE}`);
  state.data = await res.json();
  const dt = new Date(state.data.generated_at);
  document.getElementById("meta-updated").textContent =
    `Updated ${dt.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}`;
  buildDynamicControls();
  renderMethodology();
  renderAll();
}

function init() {
  const refusalChk = document.getElementById("chk-refusal-penalty");
  refusalChk.checked = state.refusalEnabled;
  const refusalRange = document.getElementById("refusal-strength-range");
  refusalRange.value = String(state.refusalStrength);
  document.getElementById("refusal-strength-val").textContent = `${state.refusalStrength.toFixed(2)}×`;

  chartFrontier = echarts.init(document.getElementById("chart-frontier"));
  chartSubscriptions = echarts.init(document.getElementById("chart-subscriptions"));
  chartProfile = echarts.init(document.getElementById("chart-profile"));
  chartBurn = echarts.init(document.getElementById("chart-burn"));

  chartFrontier.on("click", (params) => {
    if (params.data && params.data.model) togglePin(params.data.model.id);
  });
  chartSubscriptions.on("click", (params) => {
    if (params.data && params.data.planRow && params.data.planRow.bestModel) {
      togglePin(params.data.planRow.bestModel.id);
    }
  });
  chartBurn.on("click", (params) => {
    if (params.data && params.data.model) togglePin(params.data.model.id);
  });

  wireEvents();
  loadData().catch((err) => {
    document.getElementById("meta-updated").textContent = "Error loading data";
    console.error(err);
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
