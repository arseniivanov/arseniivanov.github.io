## Target

If you were asked to generate and optimize a GPU Megakernel for NVIDIA cards today, you would most likely get an LLM of your choice and go "/goal make a megakernel for the Qwen 3.8-Flash model forward pass decode for the H100, here is the vast.ai api-key make no mistakes dont reward hack". The model would probably reach for some sglang, torch.compile, Triton, CUDA, maybe CuteDSL or some other higher-level language/framework, and step-by-step improve whatever benchmark you gave it.

There is nothing wrong with this, in fact, you will probably improve performance in a very predictable nice way. More operations fusions, better tiling, less memory round-trips. Overall a nice steady performance increase.\
I will go deeper into this in the next section, but the gist is that this is a very unsystematic(vibey) way to optimize things. In my head, I call this a pseudo-greedy search.

To look at why we target GEMMs, we look at a compute-bound prefill pass with M=2048 for BF16 through one layer of Muse Glimmer 30B on an H100 that we torch.compile into 12 kernels and cudagraph. SM number on the y-axis and time on x-axis. We don't have detailed per-SM timings because we dont have access to SM counters inside cuBLAS precompiled kernels that we are routed to by torch.compile.

{{muse-glimmer-timeline}}

Analysis shows that we are reach about 96% of peak SM perf on this kernel, there is very little opportunity and gain from fusing operation.
However Roofline analysis shows that we are not yet on peak possible perf, and specific kernel TC utilization is not running on max. 
We can see that GEMMs make up 90\% of the end-to-end runtime. By [Amdahl's law](https://en.wikipedia.org/wiki/Amdahl%27s_law), it makes sense to target the GEMMs if we want to improve the performance.

The two big blue blocks are the MLP GEMMs on either side of SwiGLU. Together they account for 73.2% of the kernel time in this trace. Attention takes 3.2%. So if you could make the GEMMs 10% faster, you would gain more in end-to-end speedup than by fusing every single other operation. When we hillclimb the compiled inductor-code for 1 hour to improve it, the LLMs manage to find another fusion of about 2%, but it cannot make better improvements as the GEMM schedules are locked in.

Because of this, we settled on optimizing the GEMMs first, and then extending this to Megakernels once we got it right.
