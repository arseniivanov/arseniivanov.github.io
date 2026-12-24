## Benchmarking & Schedule Search

One of the biggest takeaways of this project was the benchmarking discrepancy. Walking around on PyTorch Conference during the middle of this project, I felt inspired to ask some of the Neolabs and inference providers on what they are optimizing against. I heard everything from "claude made the benchmark, works just fine", to "we want 85% perf on tauBench + GPQA Diamond, rest is irrelevant". It seemed in general like people did not have strong opinions about this, and that their inference task was often fully describable by their eval set.

However, when building a generic library, or general solution, this is really hard. You can't fully know or cover every single task in your set. NVIDIA for example has to make this trade-off when making cuBLAS, they can't run every shape on every cache configuration, but have to make some analytical choice.

Some of the smartest people in the field, like Pranjal who has the [H100 blog](https://cudaforfun.substack.com/p/outperforming-cublas-on-h100-a-worklog) previously mentioned, actually in my opinion messed up the benchmarking in that blog.
When running the shapes with our benchmark, we found that we couldn't reach the performance he did for the large square shapes. After testing with his benchmarking strategy from the blog, we were able to, and we found that it runs for way too few steps. The GPUs do not have time to start thermal throttling, which they will do under real workloads. 

In his [later blog on NVFP4 for B200](https://cudaforfun.substack.com/p/outperforming-cublas-on-nvfp4), he adds the important section "Benchmarking Methodology", which is much better and actually very close to what we end up doing where he mixed hot, cold and thermally throttled runs as well as longer runs.

### Some definitions

Before we describe our approach we should define some of the methodologies and terms described above.

**Cold cache** means that between every workload run, we clear the L2 cache by flushing it. Cold cache runs avoid that the workload hits the same data in consecutive benchmarks which causes them to speed up over time and benefit disproportionally from evict_last.

**Hot cache** means that we do not clear anything, but keep the benchmarking setup identical between the reference and our method. This is not realistic and is often a cause for overly optimistic numbers in various reports.

In practice, all DNN workloads are sequential graphs that run something like a half-warm cache. We will have the output from layer i sitting in the cache for layer i+1 to consume, but we will also need to load the weights of i+1 which are currently not in the cache. \
So if we hill-climb a cold-cache layer-wise benchmark for a DNN workload like an LLM fw/bw pass, we are overly pessimistic. We might for example miss that in reality our solution can use less pipeline stages for some layer input as the first operand stage is hit from L2, and compute can start earlier than expected which changes the schedule.  

In a perfect world, your benchmark is also your target. However, when the task is GEMM scheduling for a future Megakernel setting, we get into a pickle as we want to be able to provide good GEMM schedules, but in a megakernel setting, the GEMMs start to influence each other. One tile choice could be more beneficial for a subsequent GEMM, or let another computation start earlier, etc. Apart from this, an end-to-end workload is quite large, which makes each sample take longer, and adds noise from other workloads to the mix. If we would take the Muse Glimmer forward pass as an example, we would be able to benchmark 30 config variants for a single-GEMM attention in the time it takes to make a single full-kernel forward pass without counting in the warmups and other overhead.

On top of this all, there is noise coming from everywhere. The specific GPU setup, the length of your workload task, other previous workloads heating up the GPU, the execution order of tasks, the GPU might have different power setups, etc. There is some theory behind this explained by Claude to me in some chat, but measuring a 20us improvement on an end-to-end task will require more runs than on a single-GEMM one due to the noise introduced by the other layers' executions.

### Our scenario
So in our case, what we want to ensure is that we have a generally good GEMM performance that beats the cuBLAS baseline for any shape you put into it on any workload including megakernels. This is quite a broad task, and we already have a broad search space for each GEMM, how can we do this?

We set up a 2-tier benchmarking system.

1. We have a small single-GEMM benchmark called inference-v2. This takes a single GEMM shape and sweeps a set of configurations, with each configuration running a chain of 4–32 GEMMs depending on the weight size. We flush L2 before each chain, give each GEMM its own copy of the weights, and perform an untimed mul_(1) on the activations before each GEMM to simulate the previous layer producing them in a half-warm cache setting. This gives us our hot activations and cold weights. We also account for how expensive it is for the subsequent layer to consume our output by taking the difference in latency between two consecutive reads of it. After warmup, we run up to 5 rounds, interleaving our configurations with the cuBLAS reference and rotating the execution order(AB, BA, BA, AB, also described in Pranjals second blog), taking the median of the per-round averages, as the mean was found to be noisy.

2. We have the end-to-end actual workload target found in [better-benchmark](https://github.com/eellison/better-benchmark) with their benchmarking methodology. Here we take full model graphs and run them through torch.compile, once with stock Inductor and once with our best GEMM schedules from the run in 1. enabled. 

We find that we can accelerate single-GEMM benchmarking by 20x for large shapes, and 100x for small shapes by running 1. first. We find that despite the specific "realistic" half-cache setup, it's still not a 1:1 map to the final workload. The best schedule found under 1. are also the best schedule in 2. in about 55% over a very large set of schedules tested. We can improve this to 76% by saving up to 10 other good "families" of configs for each shape(different tile shapes, different pipeline depths) during the initial sweep. 

This means that for most GEMMs, we ran one large sweep over the single GEMM, and then a smaller on over the same GEMM in the end-to-end setting in 2. We also had a minor final sweep on the end-to-end scenario. 

### Thoughts on power throttling

Power throttling is a phenomena that happens on GPUs when you are working with very compute-heavy workloads. The GPU chip heats up, and in order to not damage itself from the heat, it 




