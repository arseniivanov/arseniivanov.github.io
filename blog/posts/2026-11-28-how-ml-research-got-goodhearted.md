# How the ML research competitions got Goodheart-ed into inference optimization

Two days ago, the winners of the ARC-AGI-3 leaderboard on [Kaggle](https://www.kaggle.com/competitions/arc-prize-2026-arc-agi-3) were announced. There are some write-ups already available from the leaderboard winners, and eager to see what interesting things people cooked up, I checked the write-up discussion forums to arrive on these solutions: [1st](https://www.kaggle.com/competitions/arc-prize-2026-arc-agi-3/writeups/general-approaches-now-beat-domain-specific-tricks), [2nd](https://www.kaggle.com/competitions/arc-prize-2026-arc-agi-3/discussion/755795). 

Going over them, you can see that both the solutions are completely bitter-lesson-pilled. Both found that no idea added as much performance compared to optimizing the multimodal Qwen3.8-Flash-Next to maximize token output and brute-force search the largest possible space of solutions using test-time-compute. The first place has a 3200 token/s average, while the second-place solution manages to produce 5000 tokens/s max, with a 3800 tokens/s average by a herculean effort of hardware and engineering optimizations towards the RTX PRO 6000. INT3 weight quantizations, MoE expert pruning, INT4 KV-caches, speculative decoding, CPU KV-cache offload, running 110 agent harnesses at once, etc.

I don't like this. And it's not because I am not bitter-lesson-pilled, or because I dont think the improvements are meaningful, but because it shifts the goal of the competition.
I believe that it over-optimizes us into an engineering local minima for the problem at hand. If just optimizing an existing LLM, you assume by construction that the model contains the solution to your problem in its' static search space, and the way to solve things is just to search as much as possible.

It discourages novelty in terms of competition goals, because the way to win, and the best bang-for-your-token improvement will just be compute optimization for the hardware chosen by the organizers.

The initial goals of the competitions were:

**ARC-AGI:** abstract reasoning

**modded-nanogpt**: efficient learning/training

**Hutter Prize**: compression 

All of these competitions have now in their respective way turned into hardware-specific compute optimization competitions instead. RTX PRO 6000 for ARG-AGI, 8x H100 for modded-nanogpt, and the CPU core for the Hutter Prize.

It's no secret that LLMs are heavily used to make submissions for these competitions, and LLMs are fantastic at relentlessly pursuing verifiable rewards. Compute optimization is one such reward. We always know that we will get X% improvement if we just search a wider space by computing more efficiently, why not take this free lunch?

As a last note before we go into potential solutions for the competitions. Maybe I am wrong, maybe this is it, and the most compute-efficient thing we can ever do is just an expanding brute-force search. It could be that when we have enough information to solve the task, as in that it's encoded in the weights, it's simply a search. When we do not have a solution encoded in the model, its an evolutionary search with noise added. What to search and how to search would be the question to answer. It seems like today this search is largely facilitated by '/goal optimize this solution, make no mistakes'. 
Kaggle is in the spirit of this idea hosting a competition on efficient search[ this year as well](https://www.kaggle.com/competitions/santa-2026), join in and learn about beam-search and similar concepts!
![[Pasted image 20261129042830.png]]
however I dont buy into this for making more intelligent models, because humans compress and abstract things, [it seems meaningful](https://hardcover.app/books/society-of-mind) especially when memory is scarce and costs more than compute, which it does in von-Neumann architectures. I imagine somewhere that to synthesize new concepts/do evolutionary search better, it makes sense to apply noise on the level of higher abstraction as there is room to steer from there to the bottom details.
# ARC-AGI
I think ARC-AGI is the most thorough of these competitions. It has a large team, a big audience, large cache prizes, huge participation. The creators have really good credentials, and put a lot of thought into the competition.
### Problems
* No constraint of internal search space exploration. The LLMs are allowed to roll out 1000 seeds for a problem as long as it's in end-to-end runtime of the competition.
* The observation that increasing inference speed improves the solution more than task-specific RL points to that some of the problems are already sitting in the Qwen-3.8-Flash-Next embedding space, but at a low probability. 
### Solutions
Cap the compute/memory used by the model like total FLOPs/bytes moved at something reasonable within the allocated runtime. This might force more interesting trade-offs and better search.

Also, inference speed only stops being the best target when the bottleneck is information and not search. If the model can't find the answer in it's embedding space, it needs to do something more intelligent(or a massive evolutionary search, but even here, it needs to know where to apply this, what level of abstraction). We will see in a week where the models land on the held-out datasets compared to the frontier ones.

It's worth to note that ARC-AGI-3 also has a paper track, which rewards new ideas, but these do not seem to be tied to the benchmark in the way the search alternatives are.
# Modded-NanoGPT
This competition has driven more ML architecture and learning than people think, both from direct invention, but also from stress-testing research on real tasks. Muon which is today used to train most frontier models to the point where DeepSeek re-architected their layers to support it first appeared in this competition. Sampled softmax, QK-norm, logit capping/clipping, skip-connections, ReLU^2, all gained validity as learning approaches due to their success on this competition.
### Problems
* The task allowed utilization of leftover GPU VRAM, which was left empty due to the problem being small, to train hashed n-gram tables, essentially adding 80MB of trainable parameters to the model.
* The task validation dataset is much much smaller than the training set. 
### Solutions
* We can look at the Hutter Prize for inspirations for this solution. The Hutter Prize includes an [MDL](https://en.wikipedia.org/wiki/Minimum_description_length)-like penalty by including the size of the compressed archive + the decoder. This is necessary, as otherwise the solutions would just be able to trivially cache generated bi/tri-grams in the leftover GPU memory and call it a day.
  This could be capped in two ways for modded-nanogpt. Either by simulating a larger validation set, or by just capping the memory workspace to some size.
# Hutter Prize 
Despite being the oldest of the bunch, I think that the Hutter Prize had gotten the most things right from the start by approaching the problem from an information-theoretical angle. They chose to limit multiple axes of optimization in order to force the solutions into a trade-off. We are limited by: Compute, Runtime, and RAM all at once. Also, the final solution includes the encoder and decoder, this is great and prevents a lot of reward-hacking as seen in the modded-nanogpt.

In general, I think my perceived issues with the task shift the goalposts a bit 
### Problems
- Offline static task - The enwik9 snapshot that is being compressed is a static corpus. We end up with some very crude, hard-coded optimizations that for example specifically pre-process certain probabilities for XML tags that often appear in the corpus. This leads to: hardcoding, and amortization of compute. The biggest 8MB compression jump from this year came in large parts from an offline trained Transformer model on this specific corpus, which was done on many GPUs instead of the Laptop CPU core given in the competition, amortizing the compression.
### Solutions:
A solution to the offline task problem is well-known to any statistics researcher, and it's to use a held-out test-set.
Take a random 1GB snapshot from another website and use that as the reference test to measure the compression.
This does shift the goalpost a bit. You can argue that an encoder trained on history will not do well on biological terminology, and you would be right, but the ability to adapt the encoder to this unseen distribution at test-time would be a research feat.

There are some arguments against this, for example Grant/3Blue1Brown at the [end of this video](https://www.youtube.com/watch?v=qbsb9DpdZ6s) shows that the online updates that the model is doing during decode is an intelligent action, and I agree with this, but this unfolding/unrolling is still a deterministic compute/memorization offline trade-off. If you train on the specific distribution, you will have a good context-dependent adjuster for that distribution in particular. If it instead was made as a general steering solution based on the context, it would perhaps require some tricks with the online updates of the embeddings, but that would be really impressive, and a cool outcome of a competition.

---
### Concluding
I am also a believer that the chosen compute substrate guides this research. MoE for example was inefficient at its' conception, but later more efficient collective ops got optimized, tensormap abstractions got made, and it's now a given architecture for any large model. However the current hardware accelerators provides you peak compute with dense linear algebra, so any practical sparsity has to work on the tensor level or fall out from some other constraint on dense models.

Finally, I think that the leaderboard graph captures the trade-off between task specificity and generalization quite nicely. To the right are the various frontier models solving the task, and to the left is the best task-specific submission from the competition. When you only have a single task to solve and can remove unrouted experts, you can span a smaller subspace and search it faster and cheaper. ![[Pasted image 20261206023553.png]]