## Theory and Design

In order to not build something meaningless that can be outdone by simply putting an agent in a harness loop, we need to understand the downsides of the current agentic paradigm of such hill-climbing.

One pain-point with agentic hill-climbing is that the models get stuck in local minima. Some GPUMODE competition contestants had to make specific prompts for the agent to "think outside the box", or even sub-agents that stopped existing agent runs from trying to make impossible improvements at dead ends. This is not a systematical approach to search the space of performant kernels, you are at the grace of the harness and the plain-text system you set up. For the next LLM iteration this harness might be deadweight.

A second pain-point with hill-climbing is that it often targets one or few heuristic changes at a time, which is not the GPU reality of things. When optimizing GPU workloads, you have a lot of heuristics/configs you can change, and the relationships between these are non-linear. The agent might try a feature, and then not see a benefit to the target and leave that path. However that feature could, in combination with another feature or with 2 other features, yield an improvement. You can document and pass in some priors you know that are perhaps worth trying, but there is no systematic way to capture this directly in the LLMs. In fact some labs that have tried to save such libraries/traces have found that it is not translateable between workloads, and that it pollutes the context of the LLMs who do better with a fresh search.

A third pain-point with current LLM models is that they struggle to directly write PTX code due to the sheer size of the PTX files. For some of our large unrolled GEMMs, we find that the PTX ends up being 80-120kB large for a single GEMM. This is just too much for an LLM model to be able to accurately address and adjust with the granularity we need using the current model iterations context sizes and attention methods. We did try to build schedules directly in PTX, but this does not turn out well.

A big theory on the design of our compiler has been to not include warp-specialization. \
Warp specialization is often treated as mandatory on modern NVIDIA GPUs, largely because it makes asynchronous producer-consumer pipelines easier for human authors to reason about and more tolerant of variable memory latencies for example when L2 cache is missed by a TMA. However, it has its issues as well. Partitioning warps into fixed roles introduces explicit sync overhead (both producer and consumer need mbarriers to signal to each other instead of just having one and relying on the causality of the pipelined schedule[^sidenote]), predicated spin-waits which are inefficient, and static resource fragmentation(a bad register allocation for specific warps can prevent a good schedule).

[^sidenote]: There is an exception when we have cluster-TMA and we need double-sided mbarriers anyway even with software pipelining to avoid overwriting the data on a slow SM when multicasting.

Another reason is that warp-specialization leads to a much more complex compiler. [Twill](https://arxiv.org/abs/2512.18134) takes O(minutes) to compile a GEMM compared to our software-pipelined solution which is O(milliseconds) due to their SMT constraint solving. [Tawa](https://www.csl.cornell.edu/~zhiruz/pdfs/tawa-cgo2026.pdf) is similarly requiring aref and pipeline depth-tuning which adds complexity and compile-time.

As [Rohan's blog](https://rohany.github.io/blog/warp-specialization/) explains, warp specialization is a trade-off rather than a given. For regular, compute-bound workloads like GEMM, well-scheduled static software pipelining can match or outperform it by not having the constraints listed above. Because our kernel author is no longer human, and because our LLM-driven search loop can benefit from fast compilation to PTX for iteration speed. We are betting on fast, shape-specific static scheduling which is the first path Rohan outlines:

> 1\) GPU hardware may become easier to program and need warp specialization in fewer cases (unlikely),

We don't see the hardware getting simpler, but we see that a compiler and search loop can absorbing the scheduling complexity so we don't have to pay the compile and runtime overheads of warp specialization.

We choose PTX as our targeted lowering as this is the lowest level hardware-agnostic complete language that will be able to lower to different NVIDIA GPUs. If we stop higher up, we will leave a lot of performance in the hands of the NVIDIA compiler engineers, who had different, probably more general goals than we do. We also had an ablation that lowered directly to SASS, which was useful sometimes, but not enough to justify the complexity at our workloads. \
We also found that a lot of the current deficiencies in perf from kernel schedule search approaches like Twill, Tawa, Helion, TLX, stem from that they use Triton as the lowering target abstraction. When we sweep the GEMM shapes, we can see that often the winning schedule is choosing a non-power-of-2 schedule that wave-quantizes well. For example for a shape like 2048x2304 we can run a single wave of 128x144 while Triton has to either run 2 waves at 128x128, or one at 128x256, which leaves 40% of SMs with no work. When running 128x256 and hinting with masking to Triton about which rows to use to land in a single wave, it still is not able to compile to non-power-of-2 shapes.

Lastly, we kind of need to accept that LLMs are a part of the world now, and we should use their powers to their greatest extent. The LLMs are good at hill-climbing, but bad at creating diverse systematic seeds, so the compiler library should be constructed in a way that an agent can use it to generate a non-trivial number of seeds quickly, that then can be hill-climbed for the best solution.

So we land on an outline of some design principles for our framework:

GEMM is the first-class compilation target\
PTX lowering\
No warp-specialization\
LLM-Agent-Friendly Interface

Which should yield us a very performant compiler library that an LLM agent can use to quickly search and find good diverse GEMM schedules.
