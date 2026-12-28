## Compiler

So we have all these configs, how does the compiler look like? Let's take the square GEMM, $M=N=K=4096$, in BF16.

This is roughly what we start with in Ayla. Both inputs are contiguous along K, so in PyTorch this would be `c = a @ b.T`.

```
%a, %b, %c: gmem<4096x4096xbf16>
%zero: rmem<f32> = constant 0.0
matmul(%a, %b, %c, %zero) collective=xyz.grid
```

I've simplified the IR a bit below to not overwhelm. If you are interested in-depth, I suggest pulling down the library and looking at the IR after every pass. We keep the same 16×16 grid of 128-thread CTAs throughout. If you follow just one CTA, say `bx = by = 0`, it computes four 64×256 output tiles starting at rows 0, 1024, 2048 and 3072. That's the outer `m` loop in all four snippets.

{{gemm-lowering}}

**Tiling.** `TileMatmul` first figures out which part of A and B we need for our output tile. At this point `tile` is just a view. We then tile K in chunks of 64, so we have 64 iterations to accumulate into the same output tile.

**Buffer promotion.** `PromoteBuffers` puts the FP32 accumulator in the warpgroup's registers and inserts the two TMA loads into shared memory. For each iteration we need a 64×64 tile of A and a 256×64 tile of B. At 2 bytes per element that's 40 KiB. Each `mma` above stands for four K=16 WGMMA instructions but I cant fit it meaningfully on-screen for this example.

**Loop unrolling.** `MultiBuffer` gives us two slots for each operand and `UnrollLoop` unrolls the K loop by two. `LowerToAsync` makes the issues and waits explicit. I've abbreviated the two TMA moves into `load(slot, t)`. If you look at the third snippet we now use 80 KiB of shared memory and still wait for every single load immediately after issuing it.

**Pipelining.** `PipelineLoop` moves loads across iterations and `ScheduleAsync` moves them as early as the dependencies allow. Look at what happens to slot 0. As soon as we're done computing on tile 0 we can start loading tile 2 into that same slot, while we compute on tile 1 in slot 1. This is possible due to the increased operand stages.


Note that this is the subslice of the passes, in practice we can have partial completions using the wgmma_group flags to overlap granular inner-loop wgmmas with coming loads, etc.

<details class="blog-dropdown">
<summary>Print the full Ayla IR for this schedule</summary>

From the root of [Ayla](https://github.com/frgossen/ayla/tree/33e3344c3cf930cc80b9479e03e89f2422be1336), run this in the project's Python environment.

```python
from ayla.gemm_collection.gemm import (
    auto_matmul_4096_wgmma256_wg_tma_store_module as build,
)

module = build(
    problem_size=4096, dtype="bf16",
    output_m_tile=64, output_n_tile=256,
    output_m_tiles_per_cta=4,
    operand_k_tile=64, operand_stages=2,
)
print(module)
```

The [actual pipeline](https://github.com/frgossen/ayla/blob/33e3344c3cf930cc80b9479e03e89f2422be1336/ayla/pipelines/tile_matmul_pipeline.py) also peels off the first K iteration, unrolls the outer loop and spells out the writeback. I've kept the outer loop and folded the BF16 conversion, staging, TMA store and wait into `writeback` to make the schedules easier to compare.

</details>

Now, how do we know if two stages are enough to hide the load latency, or if we'd be better off using the SMEM on a larger tile? Benchmarking.
