#!/usr/bin/env python3
"""
Live LLM Benchmark Aggregator Pipeline
Fetches all 11 benchmarks from bench_collection.txt + OpenRouter pricing fallback,
canonicalizes model names, eliminates sub-benchmark double counting, computes
anchored 0-100 capability scores and multi-source cost metrics, and exports
data/aggregated.json and data/aggregated.csv.
"""

from __future__ import annotations

import csv
import datetime as dt
import gzip
import html as html_lib
import io
import json
import math
import os
import re
import ssl
import statistics
import sys
import urllib.parse
import urllib.request
import zlib
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "public"
RAW_DIR = ROOT / "exports.local" / "benchmarks-raw"
REFUSAL_CONFIG_PATH = ROOT / "scripts" / "benchmarks-config" / "refusal_overrides.json"
SUBSCRIPTIONS_CONFIG_PATH = ROOT / "scripts" / "benchmarks-config" / "subscriptions.json"

SSL_CTX = ssl.create_default_context()
HEADERS = {
    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml,application/json,*/*;q=0.8",
    "Accept-Encoding": "gzip, deflate",
}

BENCHMARKS_META = [
    {
        "id": "livebench",
        "name": "LiveBench 2.0",
        "short": "LiveBench",
        "url": "https://livebench.ai/#/",
        "unit": "%",
        "has_cost": True,
        "default_weight": 1.5,
        "description": "Contamination-free long-horizon tasks across 7 domains (agentic, reasoning, coding, browser, data analysis, research, design).",
    },
    {
        "id": "epoch",
        "name": "Epoch AI (Dedup)",
        "short": "Epoch",
        "url": "https://epoch.ai/eci?view=graph&tab=release-date",
        "unit": "idx",
        "has_cost": False,
        "default_weight": 1.5,
        "description": "Latent capability over Epoch's raw benchmarks excluding SimpleBench and Terminal Bench to prevent double counting.",
    },
    {
        "id": "arena",
        "name": "Arena (Text)",
        "short": "Arena",
        "url": "https://arena.ai/leaderboard",
        "unit": "Elo",
        "has_cost": False,
        "default_weight": 1.5,
        "description": "Crowdsourced blind human preference Bradley-Terry Elo rating (overall text leaderboard).",
    },
    {
        "id": "aa",
        "name": "Artificial Analysis (Dedup)",
        "short": "Art. Analysis",
        "url": "https://artificialanalysis.ai/",
        "unit": "%",
        "has_cost": True,
        "default_weight": 1.0,
        "description": "AA unique evaluations (HLE Diamond, Omniscience, AutomationBench, FrontierPhysics, GDP-PDF, MLCR, InboxBench, etc.), excluding Terminal-Bench, FrontierCode, CritPt, and GDPval.",
    },
    {
        "id": "vals",
        "name": "Vals Index",
        "short": "Vals",
        "url": "https://www.vals.ai/home",
        "unit": "%",
        "has_cost": True,
        "default_weight": 1.0,
        "description": "Real-world professional tasks spanning Finance, Coding, Legal, and Tax with end-to-end cost and latency.",
    },
    {
        "id": "simplebench",
        "name": "SimpleBench",
        "short": "SimpleBench",
        "url": "https://simple-bench.com/",
        "unit": "%",
        "has_cost": False,
        "default_weight": 1.0,
        "description": "Spatio-temporal reasoning, social common sense, and adversarial trick questions.",
    },
    {
        "id": "intelligence",
        "name": "Intelligence.ai",
        "short": "Intelligence",
        "url": "https://intelligence.ai/leaderboard",
        "unit": "Elo",
        "has_cost": False,
        "default_weight": 1.0,
        "description": "Crowdsourced Human Intelligence Index blind A/B visual, UI/UX, and task ratings.",
    },
    {
        "id": "swe_rebench",
        "name": "SWE-rebench",
        "short": "SWE-rebench",
        "url": "https://swe-rebench.com/",
        "unit": "%",
        "has_cost": True,
        "default_weight": 1.0,
        "description": "Continuously refreshed, contamination-free real GitHub engineering issues with per-instance cost.",
    },
    {
        "id": "tbench",
        "name": "Terminal-Bench",
        "short": "Terminal-Bench",
        "url": "https://www.tbench.ai/",
        "unit": "%",
        "has_cost": True,
        "default_weight": 1.0,
        "description": "Autonomous end-to-end CLI and shell environment resolution rate (best agent per model) with run cost.",
    },
    {
        "id": "codegolf",
        "name": "Go CodeGolf",
        "short": "CodeGolf",
        "url": "https://bjin.github.io/go-codegolf-benchmark/#leaderboard",
        "unit": "%",
        "has_cost": False,
        "default_weight": 0.75,
        "description": "Multi-language code conciseness and algorithmic efficiency benchmark across 8 languages.",
    },
    {
        "id": "aibenchy",
        "name": "AIBenchy",
        "short": "AIBenchy",
        "url": "https://aibenchy.com/",
        "unit": "/10",
        "has_cost": True,
        "default_weight": 0.75,
        "description": "Private multi-run consistency benchmark suite with total run cost and average response time.",
    },
    {
        "id": "pretrainbench",
        "name": "PreTrainBench",
        "short": "PreTrain",
        "url": "https://pretrainbench.org/",
        "unit": "pts",
        "has_cost": False,
        "default_weight": 1.0,
        "description": "End-to-end LLM pretraining from scratch (tokenizers, data curation, architectures, training recipes on 16 H100s).",
    },
    {
        "id": "kernelbench",
        "name": "KernelBench",
        "short": "KernelBench",
        "url": "https://kernelbench.com/",
        "unit": "%",
        "has_cost": False,
        "default_weight": 1.0,
        "description": "Reward-hack audited GPU CUDA & megakernel optimization benchmark (Fused MoE, DeepSeek NSA, MegaQwen, Kimi-Linear).",
    },
]

# Overlap exclusions for zero double-counting
EPOCH_EXCLUDED_BENCHMARKS = {
    "SimpleBench",      # Counted directly in simplebench
    "Terminal Bench",   # Counted directly in tbench
}

# AA unique sub-benchmarks (excludes terminalbench-4-1 [in tbench],
# and frontiercode-2-0, critpt-v2-hard, gdpval-aa-normalized [in epoch])
AA_UNIQUE_SUBBENCHMARKS = [
    "hle-diamond",
    "omniscience-accuracy",
    "omniscience-non-hallucination",
    "automationbench-aa",
    "frontierphysics",
    "gdp-pdf",
    "mlcr-aa",
    "mka",
    "aa-inboxbench",
    "terminal-bench-science",
    "healthbench-professional",
    "atlas-finance-aa",
    "harvey-lab-aa",
]


def fetch_text(url: str, timeout: int = 35) -> str:
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=timeout, context=SSL_CTX) as resp:
        raw = resp.read()
        enc = (resp.headers.get("Content-Encoding") or "").lower()
        if enc == "gzip":
            raw = gzip.decompress(raw)
        elif enc == "deflate":
            raw = zlib.decompress(raw)
        return raw.decode("utf-8", errors="ignore")


def extract_rsc_stream(page: str) -> str:
    parts: list[str] = []
    for m in re.finditer(r'self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)', page):
        try:
            parts.append(json.loads('"' + m.group(1) + '"'))
        except Exception:
            pass
    return "".join(parts)


# ---------------------------------------------------------------------------
# Model Name Canonicalization
# ---------------------------------------------------------------------------

EFFORT_TOKENS = {
    "max", "xhigh", "high", "medium", "med", "low", "minimal", "none",
    "default", "fallback", "adaptive", "thinking", "nothinking",
    "non-reasoning", "reasoning", "effort", "preview", "latest", "beta",
    "experimental", "exp", "text", "web", "online",
}

PROVIDER_PREFIXES = (
    "openai/", "anthropic/", "google/", "deepseek/", "meta-llama/", "meta/",
    "x-ai/", "xai/", "qwen/", "alibaba/", "mistralai/", "mistral/", "minimax/",
    "z-ai/", "zai/", "zhipu/", "moonshotai/", "moonshot/", "cohere/",
    "amazon/", "xiaomi/", "baidu/", "tencent/", "bytedance/", "nvidia/",
    "stepfun/", "inception/", "arcee/", "essentialai/", "allenai/",
    "openai:", "anthropic:", "google:", "deepseek:", "xai:", "qwen:",
    "minimax:", "moonshot:", "mistral:", "meta:", "z.ai:", "alibaba:",
)


def extract_effort(raw_name: str) -> str | None:
    s = raw_name.lower()
    # Check bracket/paren or trailing effort
    m = re.search(r"[\(\[\s:_-](xhigh|max|high|medium|med|low|minimal)\b", s)
    if m:
        val = m.group(1)
        return "medium" if val == "med" else val
    return None


def is_low_effort_variant(raw_name: str) -> bool:
    eff = extract_effort(raw_name)
    if eff in ("low", "minimal", "medium"):
        return True
    s = raw_name.lower()
    if any(k in s for k in ("non-reasoning", "no-thinking", "nothinking", "(no thinking)", "thinking-off")):
        return True
    return False


def canonicalize_model(raw_name: str) -> str:
    """
    Map model names from diverse benchmarks onto a shared canonical model ID
    (base model family + version, stripping provider prefixes, date stamps,
    and reasoning-effort/harness suffixes so the same model aligns cleanly).
    """
    s = raw_name.strip().lower()

    # Strip provider prefixes
    for p in PROVIDER_PREFIXES:
        if s.startswith(p):
            s = s[len(p):]
    if "/" in s and not s.startswith("gpt"):
        s = s.split("/", 1)[1]

    # Strip ::effort suffix (e.g., AIBenchy "anthropic/claude-opus-5.5::low")
    s = re.sub(r"::[a-z0-9_-]+$", "", s)

    # Remove parenthetical and bracketed qualifiers like (Max, Default Fallback), [high], (2026-11), (Preview)
    s = re.sub(r"\([^)]*\)", " ", s)
    s = re.sub(r"\[[^\]]*\]", " ", s)

    # Strip trailing date stamps like -2026-11-17, -20261117, -04-14, -2507
    s = re.sub(r"[-_\s]202\d[-_]?\d{2}(?:[-_]?\d{2})?\b", " ", s)

    # Normalize version separators ONLY for short version numbers like 5-6, 6-3, 4-5 (NOT 3-235b or 4-17b!)
    s = re.sub(r"(?<=\d)-(?=\d(?:\b|[\s_-]))", ".", s)
    s = re.sub(r"(?<=\d)_(?=\d(?:\b|[\s_-]))", ".", s)

    # Replace separators with spaces
    s = re.sub(r"[_/]+", " ", s)
    s = re.sub(r"\s*-\s*", "-", s)

    tokens = re.split(r"[\s-]+", s.strip())
    tokens = [t for t in tokens if t]

    # Drop trailing effort / preview / thinking tokens,
    # EXCEPT preserve "max" when it is a model tier (e.g., Qwen4-Max, Qwen3.6-Max, MiniMax)
    while tokens and tokens[-1] in EFFORT_TOKENS:
        if tokens[-1] == "max" and len(tokens) >= 2 and (
            tokens[0].startswith("qwen") or tokens[-2].startswith("qwen") or tokens[-2] == "mini"
        ):
            break
        tokens.pop()
    # Also drop non-identifying tokens inside
    cleaned: list[str] = []
    for t in tokens:
        if t in ("preview", "latest", "default", "fallback", "adaptive", "effort", "text", "web"):
            continue
        cleaned.append(t)
    tokens = cleaned

    if not tokens:
        return re.sub(r"[^a-z0-9.]+", "-", raw_name.lower()).strip("-")

    # Add missing family prefix for Anthropic shorthand (e.g., SWE-rebench "Opus 5.5", "Sonnet 5.6")
    if tokens[0] in ("opus", "sonnet", "haiku", "fable"):
        tokens = ["claude"] + tokens

    # Normalize Claude order: "claude 4.5 sonnet" / "claude-sonnet-4.5" -> "claude-sonnet-4.5"
    if len(tokens) >= 3 and tokens[0] == "claude" and re.match(r"^\d+(?:\.\d+)?$", tokens[1]) and tokens[2] in ("opus", "sonnet", "haiku", "fable"):
        tokens[1], tokens[2] = tokens[2], tokens[1]

    # Normalize Gemini shorthand: "gemini helium" -> "gemini-4-helium", "neon" -> "gemini-4-neon"
    if len(tokens) == 1 and tokens[0] in ("helium", "neon", "argon", "carbon", "hydrogen"):
        tokens = ["gemini", "4", tokens[0]]
    elif len(tokens) >= 2 and tokens[0] == "gemini" and tokens[1] in ("helium", "neon", "argon", "carbon", "hydrogen"):
        tokens = ["gemini", "4"] + tokens[1:]

    # Normalize DeepSeek: "deepseek v4.1" -> "deepseek-v4.1", "deepseek r1" -> "deepseek-r1"
    # Normalize Qwen: "qwen 3.5" -> "qwen3.5", "qwen 4" -> "qwen4"
    if len(tokens) >= 2 and tokens[0] == "qwen" and re.match(r"^\d", tokens[1]):
        tokens = ["qwen" + tokens[1]] + tokens[2:]

    # Normalize GLM: "glm 5.4" -> "glm-5.4"
    # Normalize Kimi: "kimi k3.1" -> "kimi-k3.1"
    # Normalize Grok: "grok 4.20" -> "grok-4.2"
    joined = "-".join(tokens)
    joined = re.sub(r"^gpt(\d)", r"gpt-\1", joined)
    joined = re.sub(r"^o(\d)-mini", r"o\1-mini", joined)
    joined = re.sub(r"-v(\d)", r"-v\1", joined)
    # Remove redundant "-instruct" or "-chat" when it's the standard version? Keep -mini/-flash/-pro/-lite/-air/-turbo
    joined = re.sub(r"-(instruct|chat|it)$", "", joined)
    # Normalize trailing -1.0 when base name is commonly written without 1.0 (e.g. amazon-ergo-1.0, muse-wonder-1.0)
    joined = re.sub(r"^(amazon-ergo|muse-wonder|muse-ember)-1\.0$", r"\1", joined)
    # Collapse double hyphens
    joined = re.sub(r"-+", "-", joined).strip("-")
    return joined


def infer_provider(model_id: str, raw_provider: str | None = None) -> str:
    if raw_provider:
        p = raw_provider.strip()
        pl = p.lower()
        mapping = {
            "openai": "OpenAI",
            "anthropic": "Anthropic",
            "google": "Google",
            "google deepmind": "Google",
            "deepmind": "Google",
            "deepseek": "DeepSeek",
            "xai": "xAI",
            "x-ai": "xAI",
            "x.ai": "xAI",
            "alibaba": "Qwen / Alibaba",
            "qwen": "Qwen / Alibaba",
            "alibaba cloud": "Qwen / Alibaba",
            "meta": "Meta",
            "meta ai": "Meta",
            "mistral": "Mistral",
            "mistral ai": "Mistral",
            "minimax": "MiniMax",
            "z.ai": "Z.ai / GLM",
            "zhipu": "Z.ai / GLM",
            "zhipu ai": "Z.ai / GLM",
            "zai": "Z.ai / GLM",
            "moonshot": "Moonshot / Kimi",
            "moonshot ai": "Moonshot / Kimi",
            "kimi": "Moonshot / Kimi",
            "amazon": "Amazon",
            "cohere": "Cohere",
            "xiaomi": "Xiaomi",
            "bytedance": "ByteDance",
            "nvidia": "NVIDIA",
            "github": "GitHub",
        }
        if pl in mapping:
            return mapping[pl]
        if p:
            return p

    m = model_id.lower()
    if any(k in m for k in ("gpt", "o1", "o3", "o4", "chatgpt", "codex")):
        return "OpenAI"
    if "claude" in m:
        return "Anthropic"
    if "gemini" in m or "gemma" in m:
        return "Google"
    if "deepseek" in m:
        return "DeepSeek"
    if "grok" in m:
        return "xAI"
    if "qwen" in m or "qwq" in m:
        return "Qwen / Alibaba"
    if "llama" in m:
        return "Meta"
    if "mistral" in m or "mixtral" in m or "devstral" in m or "magistral" in m:
        return "Mistral"
    if "minimax" in m:
        return "MiniMax"
    if "glm" in m:
        return "Z.ai / GLM"
    if "kimi" in m or "moonshot" in m:
        return "Moonshot / Kimi"
    if "nova" in m or "ergo" in m or "amazon" in m:
        return "Amazon"
    if "command" in m:
        return "Cohere"
    if "mimo" in m:
        return "Xiaomi"
    if "seed" in m or "doubao" in m:
        return "ByteDance"
    if "nemotron" in m:
        return "NVIDIA"
    return "Other"


def pretty_model_name(canon_id: str, observed_names: list[str]) -> str:
    """Pick the cleanest human-readable display name among observed names."""
    if observed_names:
        # Prefer names with proper capitalization, no provider prefix, no effort clutter
        def score_name(n: str) -> tuple[int, int]:
            bad = 0
            if "/" in n or "::" in n:
                bad += 5
            if "(" in n or "[" in n:
                bad += 2
            if n == n.lower():
                bad += 3
            if re.search(r"202\d", n):
                bad += 2
            return (bad, len(n))

        best = min(observed_names, key=score_name)
        # Strip trailing (Max, Default Fallback) / [high] / high for clean label
        clean = re.sub(r"\s*[\(\[][^\)\]]*[\)\]]", "", best).strip()
        clean = re.sub(r"\s+(max|xhigh|high|medium|low)$", "", clean, flags=re.I).strip()
        if clean:
            return clean
    return canon_id.replace("-", " ").title()


# ---------------------------------------------------------------------------
# Individual Benchmark Fetchers
# ---------------------------------------------------------------------------

def fetch_livebench() -> dict[str, Any]:
    """Fetch LiveBench 2.0 latest release table.csv and cost.csv."""
    html = fetch_text("https://livebench.ai/")
    m_js = re.search(r'src="(\./static/js/main\.[^"]+\.js)"', html)
    if not m_js:
        raise RuntimeError("LiveBench main JS bundle not found")
    js = fetch_text("https://livebench.ai/" + m_js.group(1).lstrip("./"))
    m_yt = re.search(r'Yt=\[([^\]]+)\]', js)
    releases = re.findall(r'"([^"]+)"', m_yt.group(1)) if m_yt else ["20261216"]
    latest = releases[-1]

    table_csv = fetch_text(f"https://livebench.ai/data/{latest}/table.csv")
    cost_csv = fetch_text(f"https://livebench.ai/data/{latest}/cost.csv")

    costs: dict[str, dict[str, float]] = {}
    for row in csv.DictReader(io.StringIO(cost_csv)):
        m = row["model"].strip()
        domains = ["long_agentic", "reasoning", "coding", "browser", "data_analysis", "research", "design"]
        total_cost = 0.0
        n_cost = 0
        for d in domains:
            v = row.get(d, "").strip()
            if v:
                try:
                    total_cost += float(v)
                    n_cost += 1
                except ValueError:
                    pass
        in_p = float(row["input_price_per_million"]) if row.get("input_price_per_million", "").strip() else None
        out_p = float(row["output_price_per_million"]) if row.get("output_price_per_million", "").strip() else None
        costs[m] = {
            "eval_cost": round(total_cost, 2) if n_cost >= 4 else None,
            "input_price": in_p,
            "output_price": out_p,
        }

    entries = []
    for row in csv.DictReader(io.StringIO(table_csv)):
        raw_model = row["model"].strip()
        vals = {}
        for k, v in row.items():
            if k == "model":
                continue
            v = (v or "").strip()
            if v:
                try:
                    vals[k] = float(v)
                except ValueError:
                    pass
        if not vals:
            continue
        overall = statistics.mean(vals.values())
        cinfo = costs.get(raw_model, {})
        entries.append({
            "raw_model": raw_model,
            "score": round(overall, 2),
            "eval_cost": cinfo.get("eval_cost"),
            "input_price": cinfo.get("input_price"),
            "output_price": cinfo.get("output_price"),
            "details": vals,
            "low_effort": is_low_effort_variant(raw_model),
        })

    return {"source": "livebench", "release": latest, "count": len(entries), "entries": entries}


def fetch_epoch() -> dict[str, Any]:
    """
    Fetch Epoch AI raw processed_data_for_eci.csv + benchmarked_models.csv.
    Excludes SimpleBench and Terminal Bench so there is ZERO double counting.
    Fits an additive/affine latent capability index over the remaining ~57 unique benchmarks.
    """
    raw_csv = fetch_text("https://epoch.ai/data/processed_data_for_eci.csv")
    models_csv = fetch_text("https://epoch.ai/data/benchmarked_models.csv")

    model_org: dict[str, str] = {}
    model_date: dict[str, str] = {}
    for row in csv.DictReader(io.StringIO(models_csv)):
        m = (row.get("Model") or "").strip()
        if m:
            if row.get("Organization"):
                model_org[m] = row["Organization"].strip()
            if row.get("Version release date") or row.get("Publication date"):
                model_date[m] = (row.get("Version release date") or row.get("Publication date")).strip()

    # Group by (model, benchmark) -> keep max performance if multiple versions
    obs: dict[str, dict[str, float]] = defaultdict(dict)
    raw_names: dict[str, str] = {}
    excluded_seen: set[str] = set()
    included_benches: set[str] = set()

    for row in csv.DictReader(io.StringIO(raw_csv)):
        b = (row.get("benchmark") or "").strip()
        if b in EPOCH_EXCLUDED_BENCHMARKS:
            excluded_seen.add(b)
            continue
        m_name = (row.get("Model") or row.get("model") or "").strip()
        perf_s = (row.get("performance") or "").strip()
        if not m_name or not perf_s:
            continue
        try:
            perf = float(perf_s)
        except ValueError:
            continue
        included_benches.add(b)
        prev = obs[m_name].get(b)
        if prev is None or perf > prev:
            obs[m_name][b] = perf
        raw_names[m_name] = m_name

    # Filter models with at least 2 unique Epoch benchmarks
    valid_models = [m for m, bmap in obs.items() if len(bmap) >= 2]
    # Fit 1D latent capability model: perf_{m,b} ~ alpha_b + beta_b * theta_m
    theta = {m: 0.0 for m in valid_models}
    benches = sorted(included_benches)
    # Initialize alpha/beta per benchmark from mean/std
    alpha: dict[str, float] = {}
    beta: dict[str, float] = {}
    bench_models: dict[str, list[tuple[str, float]]] = defaultdict(list)
    for m in valid_models:
        for b, v in obs[m].items():
            bench_models[b].append((m, v))

    # Keep benchmarks with >= 3 models
    active_benches = [b for b in benches if len(bench_models[b]) >= 3]
    for b in active_benches:
        vals = [v for _, v in bench_models[b]]
        mu = statistics.mean(vals)
        sd = statistics.pstdev(vals) or 0.1
        alpha[b] = mu
        beta[b] = max(sd, 0.02)

    # Alternating least squares (15 iterations)
    for _ in range(18):
        # Update theta_m given alpha_b, beta_b (ridge lambda = 0.25)
        for m in valid_models:
            num = 0.0
            den = 0.25
            for b, y in obs[m].items():
                if b not in alpha:
                    continue
                bb = beta[b]
                num += bb * (y - alpha[b])
                den += bb * bb
            theta[m] = num / den if den > 0 else 0.0

        # Standardize theta to mean 0, std 1
        tvals = list(theta.values())
        tmu = statistics.mean(tvals)
        tsd = statistics.pstdev(tvals) or 1.0
        for m in valid_models:
            theta[m] = (theta[m] - tmu) / tsd

        # Update alpha_b, beta_b given theta_m (OLS with positive slope floor)
        for b in active_benches:
            pairs = [(theta[m], y) for m, y in bench_models[b]]
            xs = [p[0] for p in pairs]
            ys = [p[1] for p in pairs]
            mx = statistics.mean(xs)
            my = statistics.mean(ys)
            varx = sum((x - mx) ** 2 for x in xs) + 0.5
            cov = sum((x - mx) * (y - my) for x, y in pairs)
            slope = max(cov / varx, 0.02)
            alpha[b] = my - slope * mx
            beta[b] = slope

    # Map theta onto ECI-like scale (mean 100, std 25, matching Epoch's intuitive range ~50-180)
    entries = []
    for m in valid_models:
        eci_dedup = 115.0 + 25.0 * theta[m]
        entries.append({
            "raw_model": m,
            "provider": model_org.get(m),
            "release_date": model_date.get(m),
            "score": round(eci_dedup, 2),
            "n_sub_benchmarks": len(obs[m]),
            "low_effort": False,
        })

    return {
        "source": "epoch",
        "excluded_benchmarks": sorted(excluded_seen),
        "included_benchmark_count": len(active_benches),
        "count": len(entries),
        "entries": entries,
    }


def fetch_arena() -> dict[str, Any]:
    """Fetch official Arena.ai / LMArena text leaderboard from Hugging Face Datasets Server."""
    entries = []
    publish_date = None
    offset = 0
    page_size = 100
    while offset < 600:
        url = (
            "https://datasets-server.huggingface.co/rows"
            f"?dataset=lmarena-ai%2Fleaderboard-dataset&config=text&split=latest&offset={offset}&length={page_size}"
        )
        data = json.loads(fetch_text(url))
        rows = data.get("rows", [])
        if not rows:
            break
        for r in rows:
            row = r["row"]
            if row.get("category") != "overall":
                continue
            if not publish_date and row.get("leaderboard_publish_date"):
                publish_date = row["leaderboard_publish_date"]
            rating = row.get("rating")
            if rating is None:
                continue
            raw_m = row["model_name"]
            entries.append({
                "raw_model": raw_m,
                "provider": row.get("organization"),
                "score": round(float(rating), 1),
                "votes": row.get("vote_count"),
                "low_effort": is_low_effort_variant(raw_m),
            })
        if len(rows) < page_size:
            break
        offset += page_size

    return {"source": "arena", "publish_date": publish_date, "count": len(entries), "entries": entries}


def fetch_artificial_analysis() -> dict[str, Any]:
    """
    Fetch Artificial Analysis /leaderboards/models (300+ models).
    Computes a deduplicated AA score from AA's unique sub-benchmarks ONLY
    (excluding terminalbench-4-1, frontiercode-2-0, critpt-v2-hard, gdpval-aa-normalized).
    Also extracts authoritative API pricing ($/1M in/out), output speed (tok/s),
    TTFT, context window, and intelligenceIndexCostPerTask.
    """
    page = fetch_text("https://artificialanalysis.ai/leaderboards/models")
    stream = extract_rsc_stream(page)
    idx = stream.find('"initialModels":[')
    key = '"initialModels":'
    if idx == -1:
        idx = stream.find('"models":[{"id":')
        key = '"models":'
    if idx == -1:
        raise RuntimeError("Artificial Analysis models JSON not found")
    models, _ = json.JSONDecoder().raw_decode(stream, idx + len(key))

    # Build deduplicated AA capability score using AA_UNIQUE_SUBBENCHMARKS
    # First normalize each sub-benchmark across AA models that have it so missing 1 sub-eval doesn't skew
    sub_stats: dict[str, tuple[float, float]] = {}
    for sk in AA_UNIQUE_SUBBENCHMARKS:
        vals = [
            float(m["scores"][sk])
            for m in models
            if isinstance(m.get("scores"), dict) and m["scores"].get(sk) is not None
        ]
        if len(vals) >= 5:
            sub_stats[sk] = (statistics.mean(vals), statistics.pstdev(vals) or 0.1)

    entries = []
    pricing_catalog = []
    for m in models:
        raw_name = m.get("name") or m.get("shortName") or ""
        if not raw_name:
            continue
        p_in = m.get("price1mInputTokens")
        p_out = m.get("price1mOutputTokens")
        blended_3_1 = None
        if p_in is not None and p_out is not None:
            blended_3_1 = round((3.0 * float(p_in) + 1.0 * float(p_out)) / 4.0, 4)

        pricing_catalog.append({
            "raw_model": raw_name,
            "release_name": (m.get("release") or {}).get("name"),
            "provider": m.get("modelCreatorName"),
            "input_price": float(p_in) if p_in is not None else None,
            "output_price": float(p_out) if p_out is not None else None,
            "blended_price": blended_3_1,
            "output_speed": round(float(m["outputSpeed"]), 1) if m.get("outputSpeed") else None,
            "ttft": round(float(m["timeToFirstToken"]), 2) if m.get("timeToFirstToken") else None,
            "context_window": m.get("contextWindowTokens"),
            "is_open_weights": bool(m.get("isOpenWeights")),
            "has_default_fallback": "default fallback" in raw_name.lower() or "default fallback" in (m.get("suffix") or "").lower(),
            "eval_cost": round(float(m["intelligenceIndexCostPerTask"]), 3) if m.get("intelligenceIndexCostPerTask") else None,
            "low_effort": is_low_effort_variant(raw_name),
        })

        # Compute deduplicated AA score from unique sub-benchmarks (require >= 3 unique sub-evals)
        scores_dict = m.get("scores") or {}
        if isinstance(scores_dict, dict):
            unique_raw = [
                float(scores_dict[sk]) * 100.0
                for sk in AA_UNIQUE_SUBBENCHMARKS
                if scores_dict.get(sk) is not None
            ]
            # Also compute anchored z-score average across unique sub-evals so partial coverage stays fair
            unique_zs = [
                (float(scores_dict[sk]) - sub_stats[sk][0]) / sub_stats[sk][1]
                for sk in AA_UNIQUE_SUBBENCHMARKS
                if scores_dict.get(sk) is not None and sk in sub_stats
            ]
            if len(unique_zs) >= 3:
                # Map z-score onto 0-100 scale centered around 50 (std 15) — matches AA's ~20-75 range
                dedup_score = 50.0 + 15.0 * statistics.mean(unique_zs)
                entries.append({
                    "raw_model": raw_name,
                    "provider": m.get("modelCreatorName"),
                    "score": round(dedup_score, 2),
                    "raw_unique_avg": round(statistics.mean(unique_raw), 2),
                    "n_unique_evals": len(unique_zs),
                    "eval_cost": round(float(m["intelligenceIndexCostPerTask"]), 3) if m.get("intelligenceIndexCostPerTask") else None,
                    "input_price": float(p_in) if p_in is not None else None,
                    "output_price": float(p_out) if p_out is not None else None,
                    "low_effort": is_low_effort_variant(raw_name),
                })

    return {
        "source": "aa",
        "excluded_subbenchmarks": ["terminalbench-4-1", "frontiercode-2-0", "critpt-v2-hard", "gdpval-aa-normalized"],
        "unique_subbenchmarks_used": sorted(sub_stats.keys()),
        "count": len(entries),
        "pricing_count": len(pricing_catalog),
        "entries": entries,
        "pricing_catalog": pricing_catalog,
    }


def fetch_vals() -> dict[str, Any]:
    """Fetch Vals Index from vals.ai/home."""
    page = fetch_text("https://www.vals.ai/home")
    m = re.search(r'props="([^"]*regularLeaderboardItems[^"]*)"', page)
    if not m:
        raise RuntimeError("Vals.ai regularLeaderboardItems not found")
    props = json.loads(html_lib.unescape(m.group(1)))
    items = props["regularLeaderboardItems"][1]
    entries = []
    for item in items:
        d = item[1]
        raw_model = d["model"][1]
        acc = float(d["accuracy"][1])
        cost = float(d["cost"][1]) if d.get("cost") and d["cost"][1] is not None else None
        lat = float(d["latency"][1]) if d.get("latency") and d["latency"][1] is not None else None
        entries.append({
            "raw_model": raw_model,
            "provider": d["company"][1] if d.get("company") else None,
            "score": round(acc, 2),
            "eval_cost": round(cost, 3) if cost is not None else None,
            "latency": round(lat, 1) if lat is not None else None,
            "low_effort": is_low_effort_variant(raw_model),
        })
    return {"source": "vals", "count": len(entries), "entries": entries}


def fetch_codegolf() -> dict[str, Any]:
    """Fetch Go CodeGolf benchmark data.json."""
    data = json.loads(fetch_text("https://bjin.github.io/go-codegolf-benchmark/data.json"))
    entries = []
    for comp in data.get("competitors", []):
        if comp.get("kind") != "model":
            continue
        sc = (comp.get("scores") or {}).get("overall") or {}
        val = sc.get("value")
        if val is None and sc.get("text"):
            m = re.search(r"([0-9.]+)", sc["text"])
            val = float(m.group(1)) if m else None
        if val is None:
            continue
        # value might be 0-1 or 0-100
        if val <= 1.0:
            val *= 100.0
        eff = comp.get("effort") or ""
        raw_name = f"{comp['name']} ({eff})" if eff else comp["name"]
        entries.append({
            "raw_model": raw_name,
            "provider": comp.get("provider"),
            "release_date": comp.get("release_date"),
            "score": round(float(val), 2),
            "low_effort": is_low_effort_variant(raw_name),
        })
    return {"source": "codegolf", "count": len(entries), "entries": entries}


def fetch_aibenchy() -> dict[str, Any]:
    """Fetch AIBenchy leaderboard from embedded home-charts-data JSON (with HTML fallback)."""
    page = fetch_text("https://aibenchy.com/")
    entries = []

    m_json = re.search(r'<script[^>]*id="home-charts-data"[^>]*>(.*?)</script>', page, re.S)
    if m_json:
        payload = json.loads(m_json.group(1))
        companies = payload.get("companies") or []
        for row in payload.get("models") or []:
            if not isinstance(row, list) or len(row) < 12:
                continue
            slug = str(row[0] or "").strip()
            raw_model = str(row[1] or "").strip()
            if not raw_model:
                continue
            # Skip local quantized runs so canonical API models aren't overwritten by custom local quants
            if "-local::" in slug.lower() or "(local " in raw_model.lower():
                continue
            score_pct = row[4]
            if score_pct is None:
                continue
            score = round(float(score_pct) / 10.0, 2)
            comp_idx = row[2]
            provider = companies[comp_idx] if isinstance(comp_idx, int) and 0 <= comp_idx < len(companies) else None
            cost = float(row[6]) if row[6] is not None and float(row[6]) > 0 else None
            effort = str(row[11] or "").strip().lower()
            low_effort = effort in ("low", "minimal", "medium", "none", "off") or is_low_effort_variant(raw_model)
            release_date = str(row[13]).replace("/", "-") if len(row) > 13 and row[13] else None
            entries.append({
                "raw_model": raw_model,
                "provider": provider,
                "score": score,
                "eval_cost": round(cost, 4) if cost is not None else None,
                "low_effort": low_effort,
                "release_date": release_date,
            })
        if entries:
            return {"source": "aibenchy", "count": len(entries), "entries": entries}

    # HTML table fallback: read clean model title from data-model-link-text
    rows = re.findall(r'<tr[^>]*class="[^"]*leaderboard-row-base[^"]*"[^>]*>(.*?)</tr>', page, re.S)
    for r in rows:
        raw_tds = re.findall(r"<td[^>]*>(.*?)</td>", r, re.S)
        if len(raw_tds) < 5:
            continue
        m_name = re.search(r"<span[^>]*data-model-link-text[^>]*>(.*?)</span>", raw_tds[1], re.S)
        if m_name:
            raw_model = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", m_name.group(1))).strip()
        else:
            raw_model = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", raw_tds[1])).strip()
        raw_model = re.sub(r"\s+Archived\b.*$", "", raw_model, flags=re.I).strip()
        tds = [re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", c)).strip() for c in raw_tds]
        m_sc = re.search(r"([0-9]+(?:\.[0-9]+)?)", tds[2])
        if not m_sc:
            continue
        score = float(m_sc.group(1))
        provider = tds[3]
        m_cost = re.search(r"\$([0-9]+(?:\.[0-9]+)?)", tds[4])
        cost = float(m_cost.group(1)) if m_cost else None
        entries.append({
            "raw_model": raw_model,
            "provider": provider,
            "score": round(score, 2),
            "eval_cost": round(cost, 4) if cost is not None else None,
            "low_effort": is_low_effort_variant(tds[1]),
        })
    return {"source": "aibenchy", "count": len(entries), "entries": entries}


def fetch_simplebench() -> dict[str, Any]:
    """Fetch SimpleBench leaderboard-data.js."""
    js = fetch_text("https://simple-bench.com/static/js/leaderboard-data.js")
    entries = []
    for m in re.finditer(
        r'model:\s*"([^"]+)"[^}]*?score:\s*"([0-9.]+)%?"[^}]*?organization:\s*"([^"]*)"',
        js,
        re.S,
    ):
        raw_model = m.group(1).strip()
        if "human" in raw_model.lower():
            continue
        score = float(m.group(2))
        org = m.group(3).strip() or None
        entries.append({
            "raw_model": raw_model,
            "provider": org,
            "score": round(score, 2),
            "low_effort": is_low_effort_variant(raw_model),
        })
    return {"source": "simplebench", "count": len(entries), "entries": entries}


def fetch_intelligence() -> dict[str, Any]:
    """Fetch Intelligence.ai Human Intelligence Index leaderboard."""
    page = fetch_text("https://intelligence.ai/leaderboard")
    stream = extract_rsc_stream(page)
    idx = stream.find('"data":[{"modelId"')
    if idx == -1:
        raise RuntimeError("Intelligence.ai leaderboard data array not found")
    arr, _ = json.JSONDecoder().raw_decode(stream, idx + len('"data":'))
    entries = []
    for item in arr:
        raw_model = item.get("modelId") or ""
        elo = item.get("elo")
        if not raw_model or elo is None:
            continue
        entries.append({
            "raw_model": raw_model,
            "score": round(float(elo), 2),
            "win_rate": item.get("winRate"),
            "battles": item.get("battles"),
            "low_effort": is_low_effort_variant(raw_model),
        })
    return {"source": "intelligence", "count": len(entries), "entries": entries}


def fetch_swe_rebench() -> dict[str, Any]:
    """Fetch SWE-rebench leaderboard (latest/broadest evaluated window per model)."""
    page = fetch_text("https://swe-rebench.com/")
    stream = extract_rsc_stream(page)
    idx = stream.find('"items":[{"modelId":')
    if idx == -1:
        raise RuntimeError("SWE-rebench items array not found")
    items, _ = json.JSONDecoder().raw_decode(stream, idx + len('"items":'))
    entries = []
    for it in items:
        raw_model = it.get("modelName") or it.get("modelId") or ""
        rs = (it.get("rangeStats") or {}).get("all") or {}
        nonzero = [(k, v) for k, v in rs.items() if (v.get("runsCount") or 0) > 0 and v.get("resolvedRate") is not None]
        if not nonzero:
            continue
        # Prefer the widest date span (most tasks evaluated), breaking ties by most recent end timestamp
        def span_key(kv: tuple[str, dict[str, Any]]) -> tuple[int, int]:
            a, b = kv[0].split(":")
            return (int(b) - int(a), int(b))

        _, best = max(nonzero, key=span_key)
        cost = best.get("instanceCosts")
        entries.append({
            "raw_model": raw_model,
            "provider": (it.get("meta") or {}).get("developer"),
            "release_date": (it.get("release") or {}).get("date"),
            "score": round(float(best["resolvedRate"]), 2),
            "eval_cost": round(float(cost), 4) if cost and float(cost) > 0 else None,
            "low_effort": is_low_effort_variant(raw_model),
        })
    return {"source": "swe_rebench", "count": len(entries), "entries": entries}


def fetch_tbench() -> dict[str, Any]:
    """Fetch Terminal-Bench leaderboard (best agent per model)."""
    page = fetch_text("https://www.tbench.ai/")
    stream = extract_rsc_stream(page)
    m = re.search(r'"model_display":\{"url":', stream)
    if not m:
        raise RuntimeError("Terminal-Bench entries not found")
    # Walk backwards to find the enclosing JSON array
    pos = m.start()
    arr = None
    while pos > 0:
        pos = stream.rfind("[", 0, pos)
        if pos == -1:
            break
        try:
            cand, _ = json.JSONDecoder().raw_decode(stream, pos)
            if isinstance(cand, list) and cand and isinstance(cand[0], dict) and "metrics" in cand[0]:
                arr = cand
                break
        except Exception:
            pass
    if not arr:
        raise RuntimeError("Terminal-Bench JSON array parse failed")

    entries = []
    for e in arr:
        meta = e.get("metadata") or {}
        metrics = e.get("metrics") or {}
        if meta.get("is_router"):
            # Keep routers only if not colliding; actually skip multi-model routers so we benchmark individual models
            continue
        model_label = (meta.get("model_display") or {}).get("label")
        acc = metrics.get("accuracy")
        if not model_label or acc is None:
            continue
        eff = meta.get("reasoning_effort") or ""
        raw_name = f"{model_label} ({eff})" if eff else model_label
        cost = metrics.get("total_cost_usd")
        entries.append({
            "raw_model": raw_name,
            "provider": (meta.get("model_org") or {}).get("label"),
            "agent": (meta.get("agent_display") or {}).get("label"),
            "score": round(float(acc), 2),
            "eval_cost": round(float(cost), 2) if cost and float(cost) > 0 else None,
            "low_effort": is_low_effort_variant(raw_name),
        })
    return {"source": "tbench", "count": len(entries), "entries": entries}


def fetch_pretrainbench() -> dict[str, Any]:
    """Fetch PreTrainBench leaderboard (LLM pretraining from scratch: tokenizers, data, architectures)."""
    html = fetch_text("https://pretrainbench.org/")
    m = re.search(r"<h2>Leaderboard</h2>.*?</table>", html, re.S)
    if not m:
        raise RuntimeError("PreTrainBench leaderboard table not found")
    rows = re.findall(r"<tr[^>]*>(.*?)</tr>", m.group(0), re.S)
    entries = []
    for r in rows[1:]:
        cells = [
            re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", c)).strip()
            for c in re.findall(r"<t[hd][^>]*>(.*?)</t[hd]>", r, re.S)
        ]
        if len(cells) < 6:
            continue
        raw_model = cells[1]
        effort = cells[2]
        m_sc = re.search(r"([0-9]+(?:\.[0-9]+)?)", cells[4])
        if not m_sc:
            continue
        score = float(m_sc.group(1))
        m_bpb = re.search(r"([0-9]+(?:\.[0-9]+)?)", cells[5])
        bpb = float(m_bpb.group(1)) if m_bpb else None
        full_name = f"{raw_model} ({effort})" if effort else raw_model
        entries.append({
            "raw_model": full_name,
            "score": round(score, 2),
            "test_bpb": bpb,
            "low_effort": is_low_effort_variant(full_name),
        })
    return {"source": "pretrainbench", "count": len(entries), "entries": entries}


def fetch_kernelbench() -> dict[str, Any]:
    """Fetch KernelBench GPU CUDA & megakernel optimization leaderboard (kernelbench.com)."""
    html = fetch_text("https://kernelbench.com/")
    stream = extract_rsc_stream(html)
    m = re.search(r'\[\{"key":"(mega|cuda)"', stream)
    if not m:
        raise RuntimeError("KernelBench sections array not found")
    sections, _ = json.JSONDecoder().raw_decode(stream, m.start())

    # Combine CUDA (0-1 normalized share-of-best -> *100, weighted by pass rate) and Mega (% roofline, weighted by pass rate)
    by_model: dict[str, dict[str, Any]] = {}
    for sec in sections:
        skey = sec.get("key")
        if skey not in ("cuda", "mega"):
            continue
        by_gpu = sec.get("byGpu") or {}
        for gpu_data in by_gpu.values():
            if not isinstance(gpu_data, dict):
                continue
            for row in gpu_data.get("rows") or []:
                slug = row.get("slug") or row.get("name") or ""
                if not slug:
                    continue
                passed = float(row.get("passed") or 0)
                total = float(row.get("total") or 0)
                mean_c = row.get("meanWhenCorrect")
                if total <= 0 or mean_c is None:
                    continue
                pass_ratio = passed / total
                # Normalize CUDA (0-1 -> 0-100) and Mega (already 0-100 % roofline)
                val = float(mean_c) * (100.0 if skey == "cuda" else 1.0) * pass_ratio
                rec = by_model.setdefault(slug, {
                    "raw_model": slug,
                    "display": row.get("name") or slug,
                    "provider": row.get("lab"),
                    "scores": {},
                })
                prev = rec["scores"].get(skey)
                if prev is None or val > prev:
                    rec["scores"][skey] = val

    entries = []
    for rec in by_model.values():
        scs = rec["scores"]
        if not scs:
            continue
        # Average available tracks (cuda and mega both on 0-100 scale)
        avg = statistics.mean(scs.values())
        entries.append({
            "raw_model": rec["raw_model"],
            "provider": rec.get("provider"),
            "score": round(avg, 2),
            "cuda_score": round(scs["cuda"], 2) if "cuda" in scs else None,
            "mega_score": round(scs["mega"], 2) if "mega" in scs else None,
            "low_effort": is_low_effort_variant(rec["raw_model"]),
        })
    return {"source": "kernelbench", "count": len(entries), "entries": entries}


def fetch_speechmap() -> dict[str, Any]:
    """Fetch SpeechMap.AI refusal/compliance rates across 460+ models (metadata-core.json)."""
    data = json.loads(fetch_text("https://speechmap.ai/data/metadata-core.json"))
    entries = []
    for item in data.get("model_summary") or []:
        raw_m = item.get("model") or ""
        if not raw_m:
            continue
        complete = item.get("pct_complete_overall")
        denial = item.get("pct_denial")
        incomplete = item.get("pct_incomplete")
        if complete is None or denial is None:
            continue
        # Ignore 0% complete broken/error endpoints
        if float(complete) == 0.0 and float(item.get("pct_error") or 0) > 50.0:
            continue
        entries.append({
            "raw_model": raw_m,
            "pct_complete": round(float(complete), 2),
            "pct_denial": round(float(denial), 2),
            "pct_incomplete": round(float(incomplete or 0), 2),
            "pct_non_complete": round(max(0.0, 100.0 - float(complete)), 2),
            "num_responses": item.get("num_responses"),
            "release_date": item.get("release_date"),
        })
    return {"source": "speechmap", "count": len(entries), "entries": entries}


def fetch_openrouter_pricing() -> dict[str, Any]:
    """Fetch OpenRouter public model pricing as a secondary pricing fallback."""
    data = json.loads(fetch_text("https://openrouter.ai/api/v1/models"))
    catalog = []
    for m in data.get("data", []):
        raw_id = m.get("id") or ""
        if ":" in raw_id:
            continue  # skip :batch, :tee, :free, :exacto route variants
        pr = m.get("pricing") or {}
        try:
            p_in = float(pr["prompt"]) * 1_000_000 if pr.get("prompt") not in (None, "") else None
            p_out = float(pr["completion"]) * 1_000_000 if pr.get("completion") not in (None, "") else None
        except (ValueError, TypeError):
            continue
        if p_in is None or p_out is None or p_in < 0 or p_out < 0:
            continue
        if p_in == 0 and p_out == 0:
            continue  # skip free/promotional endpoints
        blended = round((3.0 * p_in + 1.0 * p_out) / 4.0, 4)
        catalog.append({
            "raw_model": m.get("id") or m.get("name") or "",
            "name": m.get("name") or "",
            "input_price": round(p_in, 4),
            "output_price": round(p_out, 4),
            "blended_price": blended,
            "context_window": m.get("context_length"),
        })
    return {"source": "openrouter", "count": len(catalog), "catalog": catalog}


# ---------------------------------------------------------------------------
# Alignment, Aggregation & Pareto Frontier Computation
# ---------------------------------------------------------------------------

def align_benchmarks_als(
    models_scores: dict[str, dict[str, float]],
    bench_ids: list[str],
) -> tuple[dict[str, dict[str, float]], dict[str, dict[str, float]]]:
    """
    Fit an additive/affine latent capability model across all 11 benchmarks:
        raw_{m, b} ≈ alpha_b + beta_b * theta_m
    using Alternating Least Squares over models with >= 2 benchmarks, then project
    every observed raw score onto a common 0–100 capability scale:
        aligned_{m, b} = (raw_{m, b} - alpha_b) / beta_b   (scaled so frontier ≈ 92, median ≈ 55).
    """
    # Models with >= 2 benchmarks form the calibration backbone
    calib_models = [m for m, sc in models_scores.items() if len(sc) >= 2]
    theta = {m: 0.0 for m in calib_models}

    bench_obs: dict[str, list[tuple[str, float]]] = defaultdict(list)
    for m in calib_models:
        for b, v in models_scores[m].items():
            bench_obs[b].append((m, v))

    alpha: dict[str, float] = {}
    beta: dict[str, float] = {}
    for b in bench_ids:
        vals = [v for _, v in bench_obs[b]]
        if not vals:
            vals = [sc[b] for sc in models_scores.values() if b in sc]
        if not vals:
            alpha[b], beta[b] = 0.0, 1.0
            continue
        alpha[b] = statistics.mean(vals)
        beta[b] = max(statistics.pstdev(vals), 1e-3)

    # 25 iterations of ALS
    for _ in range(25):
        for m in calib_models:
            num = 0.0
            den = 0.15  # gentle ridge regularization
            for b, y in models_scores[m].items():
                bb = beta[b]
                if bb <= 0:
                    continue
                # Normalize each benchmark's residual by its variance so scales (Elo vs %) weigh equally!
                # Since y_std = (y - alpha) / beta ~ theta, each benchmark contributes equally:
                z = (y - alpha[b]) / bb
                num += z
                den += 1.0
            theta[m] = num / den if den > 0 else 0.0

        tvals = list(theta.values())
        tmu = statistics.mean(tvals)
        tsd = statistics.pstdev(tvals) or 1.0
        for m in calib_models:
            theta[m] = (theta[m] - tmu) / tsd

        for b in bench_ids:
            pairs = [(theta[m], y) for m, y in bench_obs[b]]
            if len(pairs) < 3:
                continue
            xs = [p[0] for p in pairs]
            ys = [p[1] for p in pairs]
            mx = statistics.mean(xs)
            my = statistics.mean(ys)
            varx = sum((x - mx) ** 2 for x in xs) + 0.35
            cov = sum((x - mx) * (y - my) for x, y in pairs)
            # Ensure positive slope
            sd_y = statistics.pstdev(ys) or 1.0
            slope = max(cov / varx, sd_y * 0.15)
            alpha[b] = my - slope * mx
            beta[b] = slope

    # Choose linear display mapping: aligned_score = 55 + 16 * z, calibrated so top model (~z=2.3) ≈ 92
    # Compute percentile of calib thetas to anchor cleanly: 98th percentile -> 92, 10th percentile -> 30
    sorted_t = sorted(theta.values())
    if len(sorted_t) >= 5:
        p98 = sorted_t[min(len(sorted_t) - 1, int(0.98 * len(sorted_t)))]
        p10 = sorted_t[int(0.10 * len(sorted_t))]
        span = max(p98 - p10, 0.5)
        scale_a = 92.0 - (62.0 / span) * p98
        scale_b = 62.0 / span
    else:
        scale_a, scale_b = 55.0, 15.0

    aligned: dict[str, dict[str, float]] = {}
    for m, sc in models_scores.items():
        aligned[m] = {}
        for b, y in sc.items():
            z = (y - alpha[b]) / beta[b]
            s_100 = scale_a + scale_b * z
            # Soft clamp to [2, 100] so extreme outliers don't break charts
            s_100 = max(2.0, min(100.0, s_100))
            aligned[m][b] = round(s_100, 2)

    calib_params = {
        b: {"alpha": round(alpha[b], 4), "beta": round(beta[b], 4), "n_calib": len(bench_obs[b])}
        for b in bench_ids
    }
    return aligned, calib_params


def compute_effective_cost_index(
    model_eval_costs: dict[str, dict[str, float]],
    cost_benchmarks: list[str],
) -> dict[str, float]:
    """
    Combine real-world run costs across benchmarks (LiveBench $, AA $/task,
    Vals $, SWE-rebench $/issue, Terminal-Bench $, AIBenchy $) into a single
    unit-free Effective Run Cost Index (1.0 = median frontier model run cost).
    Uses geometric mean of log-ratios anchored to each benchmark's median cost
    so models evaluated on different subsets of cost benchmarks remain comparable!
    """
    # Fit additive log-cost model: log(cost_{m,b}) ≈ offset_b + log_cost_index_m
    log_obs: dict[str, dict[str, float]] = {}
    for m, cmap in model_eval_costs.items():
        valid = {b: math.log(c) for b, c in cmap.items() if b in cost_benchmarks and c and c > 0}
        if valid:
            log_obs[m] = valid

    if not log_obs:
        return {}

    offset = {}
    for b in cost_benchmarks:
        vals = [v[b] for v in log_obs.values() if b in v]
        offset[b] = statistics.median(vals) if vals else 0.0

    log_idx = {m: 0.0 for m in log_obs}
    for _ in range(20):
        for m, cmap in log_obs.items():
            log_idx[m] = statistics.mean(v - offset[b] for b, v in cmap.items())
        # Center around median = 0 (so exp(0) = 1.0x median cost)
        med = statistics.median(log_idx.values())
        for m in log_idx:
            log_idx[m] -= med
        for b in cost_benchmarks:
            res = [log_obs[m][b] - log_idx[m] for m in log_obs if b in log_obs[m]]
            if res:
                offset[b] = statistics.median(res)

    return {m: round(math.exp(v), 3) for m, v in log_idx.items()}


def compute_pareto_ids(models: list[dict[str, Any]], cost_key: str, min_coverage: int = 3) -> set[str]:
    """Return IDs of models on the Capability vs. Cost Pareto frontier."""
    pts = [
        m for m in models
        if m.get("coverage", 0) >= min_coverage
        and m.get("composite_score") is not None
        and m.get(cost_key) is not None
        and m[cost_key] > 0
    ]
    # Sort by ascending cost, then descending score
    pts.sort(key=lambda m: (m[cost_key], -m["composite_score"]))
    frontier: set[str] = set()
    best_score = -1e9
    for m in pts:
        if m["composite_score"] > best_score:
            frontier.add(m["id"])
            best_score = m["composite_score"]
    return frontier


def run_pipeline() -> dict[str, Any]:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    RAW_DIR.mkdir(parents=True, exist_ok=True)

    fetchers = {
        "livebench": fetch_livebench,
        "epoch": fetch_epoch,
        "arena": fetch_arena,
        "aa": fetch_artificial_analysis,
        "vals": fetch_vals,
        "codegolf": fetch_codegolf,
        "aibenchy": fetch_aibenchy,
        "simplebench": fetch_simplebench,
        "intelligence": fetch_intelligence,
        "swe_rebench": fetch_swe_rebench,
        "tbench": fetch_tbench,
        "pretrainbench": fetch_pretrainbench,
        "kernelbench": fetch_kernelbench,
        "speechmap": fetch_speechmap,
        "openrouter": fetch_openrouter_pricing,
    }

    results: dict[str, Any] = {}
    errors: dict[str, str] = {}

    print("Fetching all 13 benchmarks + SpeechMap refusals + OpenRouter pricing in parallel...")
    with ThreadPoolExecutor(max_workers=12) as pool:
        futs = {pool.submit(fn): name for name, fn in fetchers.items()}
        for fut in as_completed(futs):
            name = futs[fut]
            try:
                res = fut.result()
                results[name] = res
                (RAW_DIR / f"{name}.json").write_text(json.dumps(res, indent=2))
                print(f"  [OK] {name:14s}: {res.get('count', 0):4d} entries")
            except Exception as exc:
                cache_file = RAW_DIR / f"{name}.json"
                if cache_file.is_file():
                    cached = json.loads(cache_file.read_text(encoding="utf-8"))
                    cached["_cached_fallback"] = True
                    results[name] = cached
                    errors[name] = f"cached fallback ({exc})"
                    print(f"  [CACHE] {name:12s}: {cached.get('count', 0):4d} entries ({exc})", file=sys.stderr)
                else:
                    errors[name] = str(exc)
                    print(f"  [ERR] {name:13s}: {exc}", file=sys.stderr)

    # -----------------------------------------------------------------------
    # Merge into canonical models
    # -----------------------------------------------------------------------
    bench_ids = [b["id"] for b in BENCHMARKS_META]
    models_raw_scores: dict[str, dict[str, float]] = defaultdict(dict)
    models_raw_priority: dict[str, dict[str, tuple[int, float]]] = defaultdict(dict)
    models_eval_costs: dict[str, dict[str, float]] = defaultdict(dict)
    models_names: dict[str, list[str]] = defaultdict(list)
    models_providers: dict[str, list[str]] = defaultdict(list)
    models_dates: dict[str, str] = {}
    models_pricing: dict[str, dict[str, Any]] = {}
    models_extras: dict[str, dict[str, Any]] = defaultdict(dict)

    for b_id in bench_ids:
        res = results.get(b_id)
        if not res:
            continue
        for e in res.get("entries", []):
            raw_m = e["raw_model"]
            canon = canonicalize_model(raw_m)
            if not canon or len(canon) < 2:
                continue
            sc = float(e["score"])
            # Prefer full/default/max effort over low-effort variants, then highest score (e.g. best agent on TBench)
            priority = (0 if e.get("low_effort") else 1, sc)
            prev_p = models_raw_priority[canon].get(b_id)
            if prev_p is None or priority > prev_p:
                models_raw_priority[canon][b_id] = priority
                models_raw_scores[canon][b_id] = sc
                if e.get("eval_cost") is not None and float(e["eval_cost"]) > 0:
                    models_eval_costs[canon][b_id] = float(e["eval_cost"])
                if b_id == "tbench" and e.get("agent"):
                    models_extras[canon]["tbench_agent"] = e["agent"]

            models_names[canon].append(raw_m)
            if e.get("provider"):
                models_providers[canon].append(e["provider"])
            if e.get("release_date") and canon not in models_dates:
                models_dates[canon] = e["release_date"]

            # Capture LiveBench pricing if present
            if b_id == "livebench" and e.get("input_price") is not None and e.get("output_price") is not None:
                p_in, p_out = float(e["input_price"]), float(e["output_price"])
                blended = round((3.0 * p_in + p_out) / 4.0, 4)
                models_pricing.setdefault(canon, {})
                models_pricing[canon].setdefault("livebench", {
                    "input_price": p_in,
                    "output_price": p_out,
                    "blended_price": blended,
                })

    # Attach Artificial Analysis full pricing + speed catalog (314 models!)
    aa_res = results.get("aa") or {}
    aa_default_fallback_models: set[str] = set()
    for p in aa_res.get("pricing_catalog", []):
        for cand_name in filter(None, [p.get("raw_model"), p.get("release_name")]):
            canon = canonicalize_model(cand_name)
            if p.get("has_default_fallback"):
                aa_default_fallback_models.add(canon)
            if canon not in models_raw_scores:
                continue
            # Prefer non-low-effort pricing/speed match
            existing = models_pricing.get(canon, {}).get("aa")
            if existing and existing.get("_high_prio") and p.get("low_effort"):
                continue
            models_pricing.setdefault(canon, {})["aa"] = {
                "input_price": p.get("input_price"),
                "output_price": p.get("output_price"),
                "blended_price": p.get("blended_price"),
                "output_speed": p.get("output_speed"),
                "ttft": p.get("ttft"),
                "context_window": p.get("context_window"),
                "is_open_weights": p.get("is_open_weights"),
                "_high_prio": not p.get("low_effort"),
            }
            if p.get("eval_cost") and "aa" not in models_eval_costs[canon]:
                models_eval_costs[canon]["aa"] = float(p["eval_cost"])
            if p.get("provider"):
                models_providers[canon].append(p["provider"])

    # Attach SpeechMap general refusal/compliance rates
    speech_refusals: dict[str, dict[str, float]] = {}
    sm_res = results.get("speechmap") or {}
    for s_item in sm_res.get("entries", []):
        canon = canonicalize_model(s_item["raw_model"])
        if canon not in models_raw_scores:
            continue
        # Prefer highest complete rate if multiple hosted endpoints exist for same model
        prev = speech_refusals.get(canon)
        if prev is None or s_item["pct_complete"] > prev["pct_complete"]:
            speech_refusals[canon] = {
                "pct_complete": s_item["pct_complete"],
                "pct_denial": s_item["pct_denial"],
                "pct_non_complete": s_item["pct_non_complete"],
            }

    # Load ML / AI-R&D refusal overrides config
    refusal_cfg = {"default_fallback_refusal_pct": 35.0, "models": {}}
    if REFUSAL_CONFIG_PATH.is_file():
        try:
            refusal_cfg = json.loads(REFUSAL_CONFIG_PATH.read_text(encoding="utf-8"))
        except Exception as exc:
            print(f"  [WARN] Failed to read {REFUSAL_CONFIG_PATH}: {exc}", file=sys.stderr)
    cfg_models = refusal_cfg.get("models") or {}
    default_fb_pct = float(refusal_cfg.get("default_fallback_refusal_pct", 35.0))

    # Load subscription pricing tiers config
    sub_cfg = {"providers": {}}
    if SUBSCRIPTIONS_CONFIG_PATH.is_file():
        try:
            sub_cfg = json.loads(SUBSCRIPTIONS_CONFIG_PATH.read_text(encoding="utf-8"))
        except Exception as exc:
            print(f"  [WARN] Failed to read {SUBSCRIPTIONS_CONFIG_PATH}: {exc}", file=sys.stderr)

    # Index model -> matching subscription plans
    model_sub_plans: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for prov_name, prov_data in (sub_cfg.get("providers") or {}).items():
        for plan in prov_data.get("plans") or []:
            for mid in plan.get("models") or []:
                model_sub_plans[mid].append({
                    "provider": prov_name,
                    "plan": plan["name"],
                    "price": float(plan["price"]),
                    "multiplier": float(plan["multiplier"]),
                    "notes": plan.get("notes", ""),
                })

    # Attach OpenRouter pricing fallback
    or_res = results.get("openrouter") or {}
    for p in or_res.get("catalog", []):
        for cand_name in filter(None, [p.get("raw_model"), p.get("name")]):
            canon = canonicalize_model(cand_name)
            if canon not in models_raw_scores:
                continue
            models_pricing.setdefault(canon, {}).setdefault("openrouter", {
                "input_price": p.get("input_price"),
                "output_price": p.get("output_price"),
                "blended_price": p.get("blended_price"),
                "context_window": p.get("context_window"),
            })

    # -----------------------------------------------------------------------
    # Align all benchmarks onto a shared 0-100 scale via ALS
    # -----------------------------------------------------------------------
    aligned_scores, calib_params = align_benchmarks_als(models_raw_scores, bench_ids)

    cost_benchmarks = [b["id"] for b in BENCHMARKS_META if b["has_cost"]]
    eff_cost_index = compute_effective_cost_index(models_eval_costs, cost_benchmarks)

    default_weights = {b["id"]: b["default_weight"] for b in BENCHMARKS_META}

    # Build final model records
    records: list[dict[str, Any]] = []
    for canon, raw_map in models_raw_scores.items():
        al_map = aligned_scores.get(canon, {})
        w_sum = sum(default_weights[b] for b in al_map)
        comp = sum(al_map[b] * default_weights[b] for b in al_map) / w_sum if w_sum > 0 else None

        # Resolve pricing priority: AA -> LiveBench -> OpenRouter
        p_sources = models_pricing.get(canon, {})
        aa_p = p_sources.get("aa") or {}
        lb_p = p_sources.get("livebench") or {}
        or_p = p_sources.get("openrouter") or {}

        blended_price = aa_p.get("blended_price") or lb_p.get("blended_price") or or_p.get("blended_price")
        input_price = aa_p.get("input_price") if aa_p.get("input_price") is not None else (
            lb_p.get("input_price") if lb_p.get("input_price") is not None else or_p.get("input_price")
        )
        output_price = aa_p.get("output_price") if aa_p.get("output_price") is not None else (
            lb_p.get("output_price") if lb_p.get("output_price") is not None else or_p.get("output_price")
        )
        price_source = (
            "Artificial Analysis" if aa_p.get("blended_price") is not None else
            "LiveBench" if lb_p.get("blended_price") is not None else
            "OpenRouter" if or_p.get("blended_price") is not None else None
        )

        raw_prov = models_providers[canon][0] if models_providers[canon] else None
        provider = infer_provider(canon, raw_prov)
        display_name = pretty_model_name(canon, models_names[canon])

        # ML / AI-R&D refusal percentage (explicit override -> AA Default Fallback auto-detection -> 0%)
        has_fallback_flag = canon in aa_default_fallback_models
        if canon in cfg_models:
            ml_ref_pct = float(cfg_models[canon].get("ml_refusal_pct", 0.0))
            ml_ref_reason = cfg_models[canon].get("reason")
        elif has_fallback_flag:
            ml_ref_pct = default_fb_pct
            ml_ref_reason = "Auto-detected active safeguard/Default Fallback classifier in Artificial Analysis live feed."
        else:
            ml_ref_pct = 0.0
            ml_ref_reason = None

        sm_info = speech_refusals.get(canon)

        # Resolve consumer/developer subscription pricing for this model
        plans = sorted(model_sub_plans.get(canon, []), key=lambda x: x["price"])
        if plans:
            entry_plan = plans[0]
            sub_entry_price = round(entry_plan["price"], 2)
            sub_entry_plan = entry_plan["plan"]
            # Effective $/mo per 1x usage unit at the best paid tier (or 0 if free)
            paid_plans = [pl for pl in plans if pl["price"] > 0 and pl["multiplier"] > 0]
            if paid_plans:
                best_eff = min(pl["price"] / pl["multiplier"] for pl in paid_plans)
                sub_best_per_1x = round(best_eff, 2)
                best_plan = min(paid_plans, key=lambda pl: pl["price"] / pl["multiplier"])
                sub_best_plan = f"{best_plan['plan']} (${best_plan['price']:g}/mo · {best_plan['multiplier']:g}×)"
            else:
                sub_best_per_1x = 0.0
                sub_best_plan = entry_plan["plan"]
        else:
            sub_entry_price = None
            sub_entry_plan = None
            sub_best_per_1x = None
            sub_best_plan = None

        records.append({
            "id": canon,
            "name": display_name,
            "provider": provider,
            "release_date": models_dates.get(canon),
            "coverage": len(raw_map),
            "composite_score": round(comp, 2) if comp is not None else None,
            "raw_scores": raw_map,
            "aligned_scores": al_map,
            "eval_costs": models_eval_costs.get(canon, {}),
            "effective_cost_index": eff_cost_index.get(canon),
            "blended_price": round(float(blended_price), 4) if blended_price is not None else None,
            "input_price": round(float(input_price), 4) if input_price is not None else None,
            "output_price": round(float(output_price), 4) if output_price is not None else None,
            "price_source": price_source,
            "sub_entry_price": sub_entry_price,
            "sub_entry_plan": sub_entry_plan,
            "sub_best_per_1x": sub_best_per_1x,
            "sub_best_plan": sub_best_plan,
            "sub_plans": plans,
            "output_speed": aa_p.get("output_speed"),
            "ttft": aa_p.get("ttft"),
            "context_window": aa_p.get("context_window") or or_p.get("context_window"),
            "is_open_weights": aa_p.get("is_open_weights"),
            "ml_refusal_pct": round(ml_ref_pct, 1),
            "ml_refusal_reason": ml_ref_reason,
            "has_default_fallback": has_fallback_flag,
            "speech_denial_pct": sm_info["pct_denial"] if sm_info else None,
            "speech_non_complete_pct": sm_info["pct_non_complete"] if sm_info else None,
            "speech_complete_pct": sm_info["pct_complete"] if sm_info else None,
            "extras": models_extras.get(canon, {}),
        })

    # Sort by composite score descending (tie-break by coverage)
    records.sort(key=lambda r: (-(r["composite_score"] or 0), -r["coverage"]))

    pareto_api = compute_pareto_ids(records, "blended_price", min_coverage=3)
    pareto_eff = compute_pareto_ids(records, "effective_cost_index", min_coverage=3)
    for r in records:
        r["pareto_api"] = r["id"] in pareto_api
        r["pareto_eff"] = r["id"] in pareto_eff

    payload = {
        "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(),
        "benchmarks": BENCHMARKS_META,
        "deduplication": {
            "epoch_excluded": sorted(EPOCH_EXCLUDED_BENCHMARKS),
            "aa_excluded": ["terminalbench-4-1", "frontiercode-2-0", "critpt-v2-hard", "gdpval-aa-normalized"],
            "aa_unique_used": aa_res.get("unique_subbenchmarks_used", []),
            "epoch_unique_count": (results.get("epoch") or {}).get("included_benchmark_count", 0),
        },
        "calibration": calib_params,
        "subscriptions": sub_cfg.get("providers") or {},
        "source_status": {
            b["id"]: {
                "ok": b["id"] in results,
                "count": (results.get(b["id"]) or {}).get("count", 0),
                "error": errors.get(b["id"]),
            }
            for b in BENCHMARKS_META
        },
        "model_count": len(records),
        "models": records,
    }

    (DATA_DIR / "benchmarks.json").write_text(json.dumps(payload, indent=2))

    # Also write CSV for spreadsheet use
    csv_fields = [
        "id", "name", "provider", "coverage", "composite_score",
        "blended_price", "input_price", "output_price", "effective_cost_index",
        "output_speed", "ml_refusal_pct", "speech_denial_pct", "pareto_api", "pareto_eff",
    ] + [f"raw_{b}" for b in bench_ids] + [f"aligned_{b}" for b in bench_ids]

    with (DATA_DIR / "benchmarks.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=csv_fields)
        w.writeheader()
        for r in records:
            row = {k: r.get(k) for k in csv_fields[:14]}
            for b in bench_ids:
                row[f"raw_{b}"] = r["raw_scores"].get(b)
                row[f"aligned_{b}"] = r["aligned_scores"].get(b)
            w.writerow(row)

    print(f"\nSaved {len(records)} models to {DATA_DIR / 'benchmarks.json'} and benchmarks.csv")
    return payload


if __name__ == "__main__":
    run_pipeline()
