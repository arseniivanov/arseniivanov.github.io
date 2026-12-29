# Building a PTX GEMM-scheduling compiler for H100s in 4 months

*During my internship at Meta with the PyTorch Compiler team, me and [Frederik Gossen](https://github.com/frgossen) built a [custom IR compiler](https://github.com/frgossen/ayla) which compiles down into PTX for H100 GPUs with a focus on GEMMs. We show that there are still performance improvements available by scheduling GEMMs better for this now 4-year-old hardware. We demonstrate that reordering GEMM workloads using a custom compiler can bring us a 10% geomean perf improvement on over 1000 BF16/FP16 GEMM shapes against cuBLAS both with hot and cold cache set-ups without using warp-specialization. We then move to integrating this scheduler into an efficient megakernel[^sidenote] compiler. All views and benchmark notes here are my own, based on the open-sourced Ayla repository and publicly available models and benchmarks.*

[^sidenote]: In our context, a megakernel refers to one or more fused sections of a larger workgraph rather than a single kernel. This is because different workloads, for example attention and GEMM, can utilize different launch geometries. For example attention can use fewer registers and fit 2 CTAS/SM for some workloads which gives us 2 kernels for each forward pass.

## Introduction

I joined the PyTorch Compiler team as a research intern at a very unclear time for the field. Libraries started dropping dependencies in favor of generated specific code, or branching the parts of existing libraries that they find meaningful into their own custom forks. In general, the point of a software library today is very unclear.

This, together with the fact that all of the latest GPU kernel development competitions had just been condensed into agentic [hill-climbing](https://en.wikipedia.org/wiki/Hill_climbing), which in short means to optimize a specific verifiable target step-by-step to improve it without any human input, made the whole idea of making a new compiler seem stupid and in general be an "unc compiler engineer who does not want to keep up with the times"-type take.

Encouragingly, at this time, we were not alone in doing this. There was a lot of compiler inference teams and startups popping up all-over the place -- [Luminal](https://github.com/luminal-ai/luminal), [CloudRift](https://github.com/cloudrift-ai/emmy), [Together Compiler](https://www.together.ai/blog/together-compiler-continual-compilation-for-ai-inference).
There had also been fresh research coming out from NVIDIA, CMU and other top universities such as [CAKE](https://arxiv.org/abs/2608.12629), that explored agent-compiler-kernel-co-evolution. Which essentially means that an agentic loop is updating the compiler to include necessary library additions and good kernel configurations.
Clearly, there seems to still be an interest in compilers, and in order to understand why this is we need to understand the weaknesses of the current hill-climbers.
