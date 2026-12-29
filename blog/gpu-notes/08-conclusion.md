## Conclusion

Everything here is open-sourced, including the best found schedules for the carious shapes. While I feel open-source is much less meaningful than it was 5 years ago, there is a large crowd of universities and people, including me, that are token- and GPU poor. This library is for them to use and branch.

The [main branch](https://github.com/frgossen/ayla) contains ONLY human verified code. All PRs were checked by hand in order to not blow up the compiler complexity. \
The [feature/consolidated branch](https://github.com/frgossen/ayla/tree/feature/consolidated) contains the library version used for all the GEMM plots. It has more features, but they are merged by me without deep back-and-forth clean integration. \
The [gemm-chains-fp8 branch](https://github.com/frgossen/ayla/tree/gemm-chains-fp8) contains a vibe-coded library version necessary for megakernels and FP8 GEMM support. \
The [b200_port branch](https://github.com/frgossen/ayla/tree/b200_port) contains the vibe-coded B200 port. \
The [sass_lowering branch](https://github.com/frgossen/ayla/tree/sass-lowering) contains the vibe-coded SASS lowering support.

I wish I could consolidate this meaningfully, but since many of these branches were vibe-coded ablations, it is a big mess. Maybe some future LLM model will be able to clean this up meaningfully, The task is a bit too large for the current ones given the discrepancy in hardware and task.

Concluding, this is a project I am proud of. If you told me 2 years ago, when I had not touched a single line of GPU code in my life, that I would be writing a custom GPU kernel compiler that outperforms cuBLAS on the most used computational operations in the world with the PyTorch Compiler team, I would find that hard to believe.

I want to thank Frederik Gossen for suggesting this project, and teaching me compilers from 0 to here. I also want to thank the other members of the PyTorch Compiler team who I had really insightful talks with. Finally I want to extend a big thanks to the [GPUMODE community](https://www.gpumode.com/), which has organized so much of the hands-on material and competitions that enabled a setting where I was able to learn much of this. Special regards to one of the creators of the server, Mark Saroufim to whom I can trace a causal chain for many of the things above.

If you're curious what we ended up picking for some GEMM shape, here are the [schedules we found](https://github.com/frgossen/ayla/blob/33e3344c3cf930cc80b9479e03e89f2422be1336/ayla/gemm_schedule_table.py) and [how Ayla picks a schedule for a shape we haven't benchmarked](https://github.com/frgossen/ayla/blob/33e3344c3cf930cc80b9479e03e89f2422be1336/ayla/gemm_jit.py#L362). You can also look up the [exact routes we used for BetterBenchmark](https://github.com/frgossen/ayla/blob/33e3344c3cf930cc80b9479e03e89f2422be1336/ayla/better_benchmark_gemm_router.json).
