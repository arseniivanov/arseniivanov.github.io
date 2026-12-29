## Takeaways

So is our solution a silver bullet for GEMMs and the best library every made to end all GEMM libraries? Is warp-specialization dead? No.

Warp-specialization has a good role when there are register-level imbalances. Since any `setmaxnreg` requires a full sync and register invalidation, it does not make sense to change this on the fly. So whenever you have a register imbalance, which the inference space is shifting towards with FP4 operands + FP32 accumulators + softmax, you will probably benefit from some warp-specialization.

If I wanted you to take away one thing from this, it's that the GPU systems optimization space is **humongous**, and that telling LLMs to just make the best solution scratches a tiny bit of it. We looked at single GEMM computation, but imagine if we had an MoE model, or if we had some memory handling requirements like KV-cache, all of this interacts. LLMs are easy to use for optimizing and searching, but they are slow and costly. The value we can provide is to somehow give them the ability to reduce this search space, or increase the speed at which we can search for example by using partial benchmarks to get signal as we do in this work. \
[Together Compiler](https://www.together.ai/blog/together-compiler-continual-compilation-for-ai-inference) understands this well, it's more worth to search quick and adjust to your new workloads than it is to try to capture it all in some monolith library.

I also actually believe that warp-specialization is a good feature on top of this library. I have been thinking of some Frankenstein fusion where you get the best of both worlds with a fast GEMM config search, port to CuteDSL and register-optimize the TMA/epilogue.

Other small fun findings during this project were:

### LLM models still suck at understanding the library abstraction hierarchy.

Every time we want to implement a new feature, regardless of how the harness and instruction looks, the agents will reach for the last compiler pass -- lower_to_ptx_template.py, essentially hard-coding the solution into the library as an if-statement using all the attributes it needs for this special case.\
When you disallow this, it will place it one level higher up, and special-case it in a general compiler pass, which is another no-no. Having Frederik who is a really experienced compiler engineer who can steer the compiler additions and push back on feature weights was a godsend here.

This kind of makes me believe that any fully autonomous compiler-kernel-co-evolution with the current LLMs will end up being a massive template library, and essentially the compiler and the gpu-kernel library will merge into a single thing. This will actually get you surprisingly far, but you will have to pay in general expressivity. I also don't really know if we want such solutions yet. Maybe when there is some formal verification guarantees we can start trusting this, but right now I feel like you dont want to debug off-case crashes where every kernel branch is 20k lines of unseen cuda without linebreaks.

### LLM models have massive biases towards certain techniques

In the GPU kernel dev community, we already saw this happen a year ago, when GPT-4 was dead-set on putting cuda.stream into every single kernel it made. This extends to both GPT Astra and Claude Opus.
Essentially both LLMs have their ideas of how a library should look like due to their training and RL-data. When asked to optimize, they will go in similar directions time after time. For example, they will almost always reach for warp-specialization, and when asked to not warp-specialize, they will rename this concept into something else and use it anyways. It's really hard to be contrarian when using these tools :')

### Benchmarking is paramount

This might seem obvious, but it's extremely important that the metric we are optimizing against is meaningful.

I found during some of our performance exploration runs reward hacks such as partial L2 cache flushing between runs paired with evict_last cache modifier, which improves the geomean on large shapes that do not get all their data flushed, and then the LLM packaged this performance increase under the guise of a library addition, which happened to be warp specialization renamed to a different concept name to gaslight me just a little bit extra :')

Especially in a world where you can have anyone prompt the LLMs to make efficient GPU kernels, it becomes more important to understand what we are optimizing for. If this was not the case, there would be a inflow of cheaper providers by the day for open-source models on inference servers like OpenRouter. However, there is not, because large systems of memory movement and computation needs to be searched efficiently, which is a hard task to set up.

### PTXAS hinders full end-to-end perf

PTX compiles down into SASS using the PTXAS compiler. SASS is hardware-specific assembly code that is different for every NVIDIA GPU. During development, we found that we still ended up accomodating the PTXAS compiler a lot. For example, using LICM(constant hoisting from loops), we were often able to only initialize TMA descriptors once and then re-use them. However this classic compiler optimization trick did this pre-emptively, and did not allow PTXAS to choose if this should be done. For some shapes, PTXAS found that it needed registers more, so recomputing the descriptor each loop was faster than keeping the addresses live in registers.\
This essentially made our library optimized for PTXAS rather then the final computation.

I did run a small ablation where I vibe-coded a SASS lowering, starting from the assembly `ptxas` emitted for our own PTX kernels, but it gave little wins. Most of the times, the same wins could be achieved on PTX level. Bypassing PTXAS with manual register allocation was about 1-2% improvement tops, and often required passing down compiler flags all the way anyways. Ian Barber has a blog on worst-case PTXAS scenarios [here](https://ianbarber.blog/2026/11/24/ml-compiler-eng-your-job-is-np-hard/). I managed to reproduce this in Compiler Explorer by hoisting a load, but this did not appear in practice for our GEMMs. 
