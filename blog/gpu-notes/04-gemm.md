## GEMM

A GEMM or a General Matrix Multiplication, is simply the matrix multiplication from linear algebra. You take a matrix A for example with shape MxK, a matrix B with the shape KxN, and then you multiply every row with every column to reduce away the K-dimension and end up with the shape MxN.\
Both H100 blogs referenced earlier explain this in good detail. 
In Python, this simple operation can be expressed as: `C = A @ B`. However when we get down to GPU programming level, we will see that we can choose this in many different ways depending on our hardware.

With our library, we can write the same GEMM computation in 40 trillion ways because of the combinations of configs and their ranges that we can set. For example, if you profile a cuBLAS GEMM on an H100, you might see a kernel name like `nvjet_sm90_tst_128x16_64x11_4x1_v_bz_TNT`. It chooses a heuristic/config which has tst, which means we compute in bf16, accumulate in fp32 and output in bf16. It chooses 128x16 which means very tall but skinny tiles. It has 64x11, which means it loads K=64 values at once into 11 operand SMEM stages. It has a 4x1 clustering scheme which is utilizing multicasting, v is presumably vertical tile traversal order for L2 cache optimization, bz is a flag signaling to not load the output C, and TNT means that we are computing the transposed version of the workload(since both A and B are K-contiguous, we can trivially change the order of computations to C^T = B^T @ A as long as the writeback is transposed, which NVIDIA natively supports with STMATRIX). This last one is super-useful, as we get 8-element-step tile granularity in either M or N-dimension.

This is just 7 choices, and probably a non-exhaustive list of heuristics that NVIDIA uses, but we do not have insight into the rest of them. There might also be some implicit heuristics, for example, it can be that NVIDIA found that one config choice often implies another config choice, and baked that into their compiler.

When we built our library, we found 25 configs/heuristics that we list below with their ranges.

### Spanning our search space

Even if we only vary the tile shape, we have 4 choices for $M$, 45 for $N$ due to the step of 8 and 2 for $K$, and 2 for transpose. That gives us 720 tile shapes. Trying 16 input stage counts for each brings us to **11,520 candidate configurations** before we even decide how to traverse the grid or schedule the finer-grained WGMMA tiles.

| Parameter | Search domain |
| --- | --- |
| **Whole-GEMM geometry** | |
| Product orientation | `TNN`, `TNT` |
| CTA cluster dimensions $(c_m, c_n)$ | 1–8 along each axis with max product of 8 |
| Operand multicast | Off, on |
| **Operand tiles** | |
| $M$ tile extent | 64, 128, 192, 256 |
| $N$ tile extent | 32–384 in steps of 8 |
| $K$ tile extent | 64, 128 |
| Input stages | 1–16 |
| **Grid traversal** | |
| Persistent grid size / stride | Multiples of the SM count and divisors of the logical tile grid |
| Tile traversal order | $m$ first, $n$ first |
| Tiles per CTA | One tile or multiple tiles grouped along one axis |
| Output-tile loop schedule | Unrolled, rolled, rolled with prefetch |
| **WGMMA scheduling** | |
| Warpgroup $M$ extent | 64, 128, 192, 256 |
| Warpgroup $N$ extent | 8–256 in steps of 8 |
| WGMMA group size | `None`, 1, 2, 4, 8 |
| Pending WGMMA groups | 0, 1 |
| Cyclic operand pipeline | Off, on (requires at least two input stages) |
| Re-run asynchronous scheduling | Off, on |
| **Writeback** | |
| Store type | Scalar, `stmatrix` |
| Output stages | 1, 2, 3, 4, 8 |
| Output-stage slices | 1, 2, 3, 4, 8 |
| Requested output-layout width | `None`, 8, 16, 32, 64 |
| Output traversal order | Row, block |
| **Cache and assembly controls** | |
| Cache hint (LHS, RHS, output) | `None`, `evict_first`, `evict_last` |
| TMA L2 promotion (LHS, RHS) | `None`, 64, 128, 256 bytes |
| PTXAS optimization level | 0, 1, 2, 3 |

We break down the different configs onto different levels of hierarchy. We first decide on an Operand tiling, from that we can decide on the Whole-GEMM geometry, how to traverse the tiles on this geometry, how to split up the tiles at the WGMMA level, how to handle the writeback, and how to specify the various operator cache behavior + PTXAS optimizations.

In reality, the selection of valid combinations is far smaller than 40 trillion. There are resource restrictions like SMEM and registers that remove a lot of config hcombinations. Most cluster shapes are irrelevant for most workloads. There are "soft" prior-knowledge prunings that for example ignore terrible wave quantized configs, or unlikely configs for certain workloads like bounded WGMMA group sizes. In the end we get to about 300'000 realistic good schedules per GEMM.

One thing that has to be noted is that NVIDIA is using an analytical schedule for their GEMM selection. We can see this when we plot every M and N workload shape for every M and N workload with a slice of K in the image below together with some config/heuristic choices made. We can see that the cuBLAS schedules to the right are very structured. Steps along the shapes flip schedules immediately while we find more diffuse blobs of good schedules through the empirically found schedules.
![[schedule_comparison_k512.svg]]
