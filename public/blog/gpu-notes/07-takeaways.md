## Takeaways

*What have we learned from developing this megakernel compiler?*

### LLM models still suck at understanding the library abstraction hierarchy.

Every time we want to implement a new feature, regardless of how the harness and instruction looks, the agents will reach for the last compiler pass -- lower_to_ptx_template.py, essentially hard-coding the solution into the library as an if-statement using all the attributes it needs for this special case.\
When you disallow this, it will place it one level higher up, and special-case it in a general compiler pass, which is another no-no. Having Frederik who is a really experienced compiler engineer who can steer the compiler additions was a godsend here.

This kind of makes me believe that any fully autonomous compiler-kernel-co-evolution with the current LLMs will end up being a massive template library, and essentially the compiler and the gpu-kernel library will merge into a single thing. This will actually get you surprisingly far, but you will have to pay in general expressivity.

### LLM models have massive biases towards certain techniques

In the GPU kernel dev community, we already saw this happen a year ago, when GPT-4 was dead-set on putting cuda.stream into every single kernel it made. This extends to both GPT Astra and Claude Opus.
Essentially both LLMs have their ideas of how a library should look like due to their training and RL-data. When asked to optimize, they will go in similar directions time after time. For example, they will almost always reach for warp-specialization, and when asked to not warp-specialize, they will rename this concept into something else and use it anyways. It's really hard to be contrarian when using these tools :')

### Benchmarking is paramount

This might seem obvious, but it's extremely important that the metric we are optimizing against is meaningful.\

I found during some of our performance exploration runs reward hacks such as partial L2 cache flushing between runs paired with evict_last cache modifier, which improves the geomean on large shapes that do not get all their data flushed, and then the LLM packaged this performance increase under the guise of a library addition, which happened to be warp specialization to gaslight me just a little bit extra :')

### PTXAS hinders full end-to-end perf

PTX compiles down into SASS using the PTXAS compiler. SASS is hardware-specific assembly code that is different for every NVIDIA GPU. During development, we found that we still ended up accomodating the PTXAS compiler a lot. For example, using LICM(constant hoisting from loops), we were often able to only initialize TMA descriptors once and then re-use them. However this classic compiler optimization trick did this pre-emptively, and did not allow PTXAS to choose if this should be done. For some shapes, PTXAS found that it needed registers more, so recomputing the descriptor each loop was faster than keeping the addresses live in registers.\
Maybe we will see a SASS backend at some point to be able to control this as well, as unofficial reverse-engineering documentation using LLMs have gotten quite good.\
This kind of made it necessary to have a "PTXAS"-heuristic, which dumbs down our compiler in order to let PTXAS make the trade-off and reach max perf, which is not optimal.
