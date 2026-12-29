## Results

### GEMM

On the H100 we won on **724 out of 749** FP16 shapes from the PyTorch OSS benchmark, tied on one and lost on 24. With a cold cache we got an **11.35% geomean speedup**, note that we weigh all GEMMs equally rather than based on their runtime.

[![H100 FP16 speedups over cuBLAS. The dashed line marks parity and the dotted line marks the geometric mean of 1.113×.](/blog/assets/h100-fp16-distribution.png)](/blog/assets/h100-fp16-distribution.png)
On the 433 BF16 shapes from BetterBenchmark, with hot activations and cold weights, we got **7.71%**. Across the captured graphs of 18 open-source inference models in BetterBenchmark we got **4.7%** when replacing the cuBLAS routing with Ayla GEMMs; the BF16 GEMMs take up 31.7% of the GPU time on average in that baseline, so the gain is even more than proportional to the slice we capture.

We also plot the FP16 and BF16 against the H100 roofline below. The red dots are the initial GEMMs, and the green triangles are the new schedules. The red dots are connected by their respective improvements with a small line. We can learn 2 things: A lot of shapes are underoptimized even after our search. And that end-to-end workloads tend to pick better hardware-aligned shapes than OSS users.

[![H100 roofline for 724 cold-cache FP16 and 359 layer-context BF16 shapes. Red circles show cuBLAS throughput and green triangles show Ayla throughput relative to the compute ceiling.](/blog/assets/h100-roofline.png)](/blog/assets/h100-roofline.png)

While the single-GEMM improvements look good, in practice, when we gave an agent a task to optimize a specific GEMM schedule in isolation, it did just as good over the same time with CuteDSL. It also did equally as good but slightly slower with no library provided. 

### Megakernels

We take the Muse Glimmer trace from the [Target section](#target) and give Astra 6.3 high an hour to optimize the forward pass giving it various starting seeds(no library, Ayla library, CuteDSL library, as well as instruction on whether to make it a single megakernel or allow splits).

[![One-hour Muse Glimmer searches against Inductor, starting from Ayla, CuTeDSL, CUDA from scratch or Inductor's own generated code. The dashed blue segment comes from a separate run.](/blog/assets/muse-glimmer-search.png)](/blog/assets/muse-glimmer-search.png)

The baseline here at 1x is Inductor compiled, cudagraphed and PDL:d with torch 2.13 and cuBLAS 13.1.1.
We gave the agent Inductor's own generated code and it squeezed another **2.1%** out of it, 167.8ms vs 171.3ms. Starting from scratch in CUDA it got to 0.85× Inductor. With Ayla it more or less caught up with Inductor in a single kernel, and then it split it into 2 in order to improve on the attention occupancy which gives us a 9.1% gain over baseline.

The library is much better for optimizing Megakernels than just giving them a prompt like with the single-GEMMs above. We can see from the graph that the time to baseline compared to CuteDSL or no library was much better.

### Blackwell

We added a small ablation where we vibe-coded Blackwell library support, mostly adding `tcgen05.mma`, TMEM and clustering/`cta_group::2` support and rerun the search on a B200.

[![B200 speedups over cuBLAS for the same 749 FP16 shapes. The distribution straddles parity, with a geometric mean of 1.0155×.](/blog/assets/b200-fp16-distribution.png)](/blog/assets/b200-fp16-distribution.png)
We more or less tie cuBLAS. We got **1.0155× on FP16 and 0.9912× on BF16**, or 1.0065× over all 1,182 shapes. Note that the Hopper lowering was built over 2.5 months, while the Blackwell one is a week-long hillclimb. I believe that if I had more time and the Blackwell port was given more human love and better abstractions, we would be able to perform better. But even performing up to par, without warp-specialization on Blackwell is quite a feat IMHO.
