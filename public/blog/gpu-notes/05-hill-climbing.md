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

In practice, most DNN workloads are sequential graphs that run something like a half-warm cache. We will have the output from layer i sitting in the cache for layer i+1 to consume, but we will also need to load the weights of i+1 which are currently not in the cache. \
So if we hill-climb a cold-cache layer-wise benchmark for a DNN workload like an LLM fw/bw pass, we are overly pessimistic. We might for example miss that in reality our solution can use less pipeline stages for some layer input as the first operand stage is hit from L2, and compute can start earlier than expected which changes the schedule.  

In a perfect world, your benchmark is also your target. However, when the task is GEMM scheduling for a future Megakernel setting, we get into a pickle as we want to be able to provide good GEMM schedules, but in a megakernel setting all the layers start to influence each other. One tile choice could be more beneficial for a subsequent GEMM, or let another computation start earlier, a worse local choice for a GEMM might use less power and hence yield a better clock for a future GEMM. Apart from this, an end-to-end workload is quite large, which makes each sample take longer, and adds noise from other workloads to the mix. If we would take the Muse Glimmer forward pass as an example, we would be able to benchmark 30 config variants for a single-GEMM attention in the time it takes to make a single full-kernel forward pass without counting in the warmups and other overhead.

On top of this all, there is noise coming from everywhere. The specific GPU setup, the length of your workload task, other previous workloads heating up the GPU, the execution order of tasks, the GPU might have different power setups, etc. There is some theory behind this explained by Claude to me in some chat, but measuring a 20us improvement on an end-to-end task will require more runs than on a single-GEMM one due to the noise introduced by the other layers' executions.

### Our scenario
So in our case, what we want to ensure is that we have a generally good GEMM performance that beats the cuBLAS baseline for any shape you put into it on any workload including megakernels. This is quite a broad task, and we already have a broad search space for each GEMM, how can we do this?

In order to make this search doable in real-time, we set up a 2-tier benchmarking system focused on getting most signal on good configs for the least compute.

1. We have a small single-GEMM benchmark called inference-v2. This takes a single GEMM shape and sweeps a set of configurations, with each configuration running a chain of 4–32 GEMMs depending on the weight size. We flush L2 before each chain, give each GEMM its own copy of the weights, and perform an untimed mul_(1) on the activations before each GEMM to simulate the previous layer producing them in a half-warm cache setting. This gives us our hot activations and cold weights. We also account for how expensive it is for the subsequent layer to consume our output by taking the difference in latency between two consecutive reads of it. This is important because otherwise the most efficient thing to do for a GEMM is just to thrash the cache with its own weights and ruin any cache hits for future GEMMs. After warmup, we run up to 5 rounds, interleaving our configurations with the cuBLAS reference and rotating the execution order(AB, BA, BA, AB, also described in Pranjals second blog), taking the median of the per-round averages, as the mean was found to be noisy.

2. We have the end-to-end actual workload target found in [better-benchmark](https://github.com/eellison/better-benchmark) with their benchmarking methodology. Here we take full model graphs and run them through torch.compile, once with stock Inductor and once with our best GEMM schedules from the run in 1. enabled. 

We find that we can accelerate single-GEMM config search by 20x for large shapes, and 100x for small shapes by running 1. first. We find that despite the specific "realistic" half-cache setup, it's still not a 1:1 map to the final workload. The best schedule found under 1. is also the best schedule in 2. in about 55\% over a very large set of schedules tested. We can improve this to 76\% by saving up to 10 other good "families" of configs for each shape(different well-performing tile shapes, different pipeline depths) during the initial sweep in 1.

This means that for most GEMMs, we ran one large sweep over the single GEMM with 1., and then a smaller one over the same GEMM in the end-to-end setting in 2. We also had a minor final sweep on the end-to-end scenario to pick up other potential shapes (24\%). Most likely, this number is actually larger if we give the search infinite time. But we have to make trade-offs if we want something built. \
This end-to-end final 24\% search is also simplified improved by looking at the configs for similar shape families. If we have a tall skinny GEMM, it is useful to look at how other such configs looked like, so we essentially increase the prior by looking at even more good config seeds.

### Thoughts on power throttling

Power throttling is a phenomena that happens on GPUs when you are working with very compute-heavy workloads. The GPU chip heats up, and in order to not damage itself from the heat, it lower the power/clock cycles run. In a lower power/clock frequency regime, other types of kernels start doing well. You might think it would be worth switching config for this, but since the concepts are intertwined, its rarely worth to do so because the GPU will cool down and the prior optimal regime will quickly become the best again.

Pranjal checks that his kernel also beats cuBLAs at 1305 MHz for B200s when validating in his NVFP4 blog, in general it is common to ensure that your kernel still works well when throttled.

The way to alleviate power-throttling is to alleviate the amount of stuff that happens on the GPU. For example, using larger tiles means you will perform fewer memory transfers, which means less memory gate activation, which means less heat. Another example is multicasting. If a GEMM can use the same data as another GEMM, we cut the memory transfer in half and less heat is produced. NVIDIA has clearly taken this into account for their analytical model, as almost all their schedules have TPC-based clusters and multicasting enabled.

Horace He also has a [legendary blog on this](https://www.thonking.ai/p/strangely-matrix-multiplications), showing that often benchmarks are run with 0s as input, which means no transistor gate flips for subsequent GEMM runs, which means less heat produced, which means higher clock cycle and higher throughout. While not directly applicable to our schedule as we do not include data distribution, its a good concept to know about.

In our search for our project, I did not find  power-throttling as a constraint meaningful. This is mainly due to that it's confounded by so many other things, and skews the baseline. For example, if we cap power at 500W instead of running at a higher limit like 650W (700W is max TDP for H100s), we will handicap a cuBLAS kernel that only pulls 580W, making our numbers seem better. If we instead throttle to 580W to account for this, we are handicapping any of our solutions to run against the best possible cuBLAS clock. Many of our biggest gains against cuBLAS from our found schedules actually come down to simply doing less stuff(for example 60\% less L2 memory activity(sometimes multicasting can cause evictions that require more memory movement in total), or using a leaner schedule with 25\% less SASS instructions) which allows us to hold a higher clock when getting power throttled. These schedules would not have been found under a power-throttling constraint.
