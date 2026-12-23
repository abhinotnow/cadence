# Core Cadence Notes
## IndexedDB Layout:
DB: cadence-habits (10 object stores: 6 tracking tables, 4 app/sync/security tables)

### Tracking tables:
Area (e.g. "Fitness", "Learning")
 ├── Habit (recurring commitment: daily, specific weekdays, or X/week)
 │     ├── HabitLog      (what you actually did on a date: check or number)
 │     ├── HabitSkip     (intentional skip on a date, e.g. sick/rest day)
 │     └── TrackingTask  (optional linked task for a specific date/time)
 ├── TrackingTask        (standalone scheduled/one-off task with optional time)
 └── AreaDayNote         (free-text journal/context note for that Area + date)

#### area (Area) - categories, id, name, color, position, archivedAt, inactivePeriods

#### habits - recurring commitments, 
- tracking: check or numerical
- target: minimum or range 
- schedule: which days/ how many days/none
- startsOn + archivedAt + inactivePeriods : helps with historical info
- configurationHistory: when you changed habit info, effectiveFrom dates

#### logs (HabitLog) - completion records
- habitID
- areaID
- date
- value (true/number + note (optional, potential for prompt injection))

#### tasks (TrackingTask)
- id
- areaId
- habitId? (optional)
- date 
- title
- time? (optional)
- repeatRule? (optional)
- completedAt? (optional)
- value? (optional)
- note? (optional)

#### habitSkips (HabitSkip)
- habitId, date
- lets you skip a day without messing with the habit schedule

#### areaNotes (AreaDayNote)
- areaId, date, content
- just notes for an area. potential for prompt injection

### other tables
- settings: theme, day boundary hour, week starts on, rest day stuff
- sync tombstones: deletion markers so peer sync doesnt resurrect deleted logs/tasks/skips
- sync state: paired devices for WebRTC peer sync
- livevault: when passphrase protection is enabled, all the above 9 stores get cleared and encrypted into one AES-256-GCM envelope. gotta put ai info also here only

# Tempo Notes
- Stateless FastAPI backend which will run on the users machine + indexedDB memory stores as well. Why? Completely decouples the AI backend from the actual apps functionality as well as data. The app is like a fortress and gets to decide what to send out from its stores, that too read only, to the ai. 
- The ai can look at that selected filtered read only view and then make *suggestions* based on that and send it back to the app
- if user likes it they can then approve in the app itself and deterministic rules make the modifs. 

- No new tracker tables, we use the same tables as before and llm helps give us the modifications using structured output. 

- in MemoryItem, shareable is defaulted to True. The idea is if the user chooses to use the ai feature, then and then alone they get the backend and all and its by default set to sharing. If they want they can easily opt out.

- In pydantic, you can use the union to allow a field to be one of multiple different specified types. then you can use the discriminator option to let the pydantic validation logic understand on which field basis should it decide which types the input falls under. then it validates against the rules of that type instead of checking against all. great for llm outputs

- cadence lets you archive areas and habits as opposed to hard deletes so you can see historical data. archiving a habit or area puts it on inactive status. when you bring it back up you can see when you were gone, etc.

- protocol is very cool. essentially you can decouple the workings of services like your storage from a single hardcoded service or provided. protocol basically serves as a checklist, you define roughly which functions an implementation of that class should include and can specify its inputs outputs etc. so without modifying a single line of that definition you can extend or switch services or functions according to your wish by just following that initial blueprint.

- we have three major operations for the adaptive personal memory: add, supersede and reinforce candidate memory items. we could use flimsy exact keyword matches or similarity metrics like jaccard or cosine or even nlp techniques but these risk messing with the meaning of the sentences and confusing between them. its better to let the llm see the existing subject_keys and decide the operation. deterministic code then actually takes care of the implementation and has guardrails in place like checking against duplicate adding and whatnot. 
LLM is better because:
ex: 1- Can't workout today, my knee is still cooked
    2- not able to get moving, knee pain still hasnt gone away

not the greatest example but an exact keyword search would fail to equate both or even if we used things like nlp tactics, we might miss the negations in case of opposite meaning sentences. fine even if we made use of those strategies theres so many edgecases like cross language, etc etc. its better to leave semantic understanding to the one who's actually good at it: the llm. 

- the context builder is where we start working on the adaptive memory more. theres a context builder function that only lets us select the eligible memories which are shareable first of all, and then fall under the valid time constraint. within that, the memories are arranged into priority based on scope. we use message roles as well and then build the context based on a token budget that we estimate using a raw estimator (//4) or a custom tokenizer you can slot in like tiktoken. based on the budget with start putting the info into context and drop memories if they dont fit within the budget. we mention which ones were dropped and which ones are included. 

- also abstention plays a key role in building a good ai assistant. not every question deserves a response. a good assistant should state when it doesnt know and should ask instead of making stuff up. so we use a variable called low context coverage. if there isnt any existing habit/area/task info the model is given separate instructions to abstain and ask questions. also we preliminarily reject any memories which dont satisfy the confidence threshold.

- We've made LLMProvider have the protocol class and just specified what generation should take and give out (LLMResult). Even the error is provider specific. So we're preventing dependencies on any one provider, we can build different implementations for different providers and have them all be part of LLMProvider. 
Also not all model might support strict schema for structured output, so instead we give the schema and strictly validate it deterministically with a parsing function using LLMResult.model_validate_json()

- actionservice is a big deterministic checker checking every proposed action to make sure for each action the llm output is not violating rules like setting two tasks at same time, setting tasks to nonexistent habits/areas, etc.
Also we need to convert js to python for the weekdays so we use a helper (py+1)%7 coz python treats days in one way and js in the other.

- we use a plain python deterministic turn pipeline instead of something like langgraph. this is because we already know which steps should run and its a simple order, we don't want an autonomous graph deciding when to do what. the llm should just see what it can see and give some suggestions based on that, the remaining deterministic code actually validates around and executes those suggestions if approved. this takes out dependence on the llm perfectly giving us responses, since we have deterministic code in place that will guarantee functionality. 

- FastAPI is used to turn python services in a HTTP JSON (REST) API which has explicit validation against defined classes for each function, so we can reuse the same pydantic classes we built to validate each step. 
CORSMiddleware and Depends

- Every POST /chat request instantiates a fresh InMemoryStore for the model to work with. Zero PII data is stored on the backend or server, it remains within the app and is used when necessary, that too theres code in frontend to make sure what gets sent to the request is shareable only
Even within that request theres another gate in the workflow orchestrator to make sure only select info gets fed into the llm. 

- Now earlier the flow in workflow orchestrator is as follows:
1. expire stale memories (memory_service.expire_stale())
2. build context from eligible memories (context_builder.build())
3. give that context to llm to generate response (llm_provider.generate())
4. ingest the new memories (adaptive mem) (memory_service.ingest_memories())
5. validate the actions (action_service.validate_batch())
6. Figure out the next stage and give response

All of this happens for every chat turn. 
Now the problem here is with step 2. Currently a big problem is with context builder. 
For the model to give a good response it must have the necessary context. If you dump all the info you have, you cannot expect the model to do a good job consistently. 
Currently, we give the model all eligible memories ranked by a fragile parameter which is reinforcement_count and confidence.
So if a user asks "should i workout today", two separate memories: 
"knee pain" and "green tea"
might receive equal importance and be sent to the model since they are "strong" memories even though they are not relevant to the answer.
For this we need to retrieve relevant memories to the query and send them over to the model. We have three strategies: hybrid search, keyword search and semantic search. 
We have opted to go for a combination of:
keyword search (Okapi BM25) + weighted lifecycle signals 
instead of using embeddings yet. this is because:
- embeddings mean another model, more privacy concerns, more complexity.
- keyword is easy as, at most there'll only be a few memories to work with. BM25 can work hella fast. keep in mind at every turn the workflow needs to compute the results and rank. 
- we can see if embeddings genuinely provide value after establishing a baseline for plain keyword.
the formula used currently is:
mem_score = 0.6*bm25_norm_score + 0.2 * recency_score + 0.2 * reinforcement_boost + scope_boost
where:
bm25_norm_score = bm25 score on memories normalized by max score
recency_score = 1.0/(1.0  max(0.0,age_days)/30.0) #newer memories get priority
reinforcement_boost = min(1, math.log1p(m.reinforcement_count)/3)
scope_boost = 0.25 if its a short term memory. else lite


- we also need to wire this retrieval service into the aforementioned workflow by modifying few critical things:
1. make sure context builder gets the retrieved memories instead of list_all
2. make sure context builder doesnt go and shuffle the retrieved memories we worked so hard to rank by score. by default it does by reinforcement count and confidence like we said before. so we need to bypass this whenever we are retrieving and just take the memories and split into short term and long term. 
3. for tracking updated memories, update in the order: stale + touched(retrieved or not) + modified. if a memory is retrieved and modified in the same turn, modified must take priority. reinforcements/supersessions are the ones to go for

- llm is good with reasoning, not so reliable for complex math and all. so why not give it the results and do the math in deterministic code. this is where adaptive planning is implemented through reflection service. here we calculate things like completion rates and all and check all the conditions purely in code before sending it as a prompt to the llm. 

- again need to integrate this reflection service into the workflow whenever there are available recent logs, tasks, proposal feedback available in the current snapshot. this can get fed into the context builder as a compressed summary in its lowest priority slot (part of history summary)

- so we already have multiple angles of security:
first of all data and backend are kept completely apart. you can think of this like a castle and idk an external country's arriving party. castle is where you the user and your data and the app exist. you are in charge of firing the cannons, maintaing the castle (changing scheds, tasks, etc) everything is in ur hands alone
now the external country's party might give you suggestions (ai backend). it might give you gifts, etc etc. but nothing gets changed in ur castle without it being explicitly confirmed by you. 
if you leave the stupid metaphor aside, basically all the problems of oh no llm might access my critical data, llm might mess w my schedules and info irreparably are taken care of coz first of all llm and backend is not even in touch with any actions or info. the app chooses what to send to the llm through sm process, then also llm only gives its suggestions, the user has to choose whether they want to implement or not. then the implementation is purely via deterministic code. not to mention llm output is rigorously validated against. 

now we have added addition privacy gate to prevent pii transfer. simple regex can only go so far. we're also doing NER to get rid of prompt injection and piis. 


- we've also added in hybrid search and rrf. we can evaluate for keyword search or for hybrid as well. some key points:
1. we dont use numpy and vectorized operations coz theres very little memories anyways, its gonna calculate dot products hella fast
2. we use rrf to combine the bm25 scores as well as cosine similarity scores. this is coz theyre both on two diff scales so we can just combine by rank instead of value. 
3. we have a pluggable embedding model protocol so you can use whatever you want
4. got a really funny bug. so lets take an example of a query "cardio" and then docs with "sleep_routine" and "morning_jog". so both give us a bm25 score of zero (haha keyword). bm25 ranked bedtime first and jogging second coz bedtime was at index 0. 
dense cosine put jogging at first and bedtime at second. 
so rrf gives us 1/61+1/62 for both, theres a tie. so instead we're getting info for something unrelated, a sleep_routine, instead of something actually related to our query cardio.
why is this so? because we are letting items with no correlation to the query, i.e score 0.0, into the pool as well to rank. so this leads to issues like this. fix is only letting items with score >0.0 into the pool.
#btw we got index 0 for sleep routine coz sorted() gives us the sorted value unless and until items tie- then it gives the og order. so if in the og eligible memories we had sleep routine as first and jogging as second, itd give us that random info first. 
#this is for cases of extremes. like an element has no keyword match but perfect cosine. and then vice verse for the other but they get the same rrf score. 

- cadence on its own follows the local first, own your data, no subscriptions philosophy. tempo needs a server to run all the heavier processes like NER for PII redaction, LLM calls, etc etc. So that's a tradeoff for now. Server setup for a normal user is kind of annoying and janky but its the current state of the app as is. 
- We're making use of fastembed for embeddings for dense retrieval. This is because its quick ash, really good for our usecase involving users with limited number of personal memories, and also does really well with our theme of minimising the data you send out to external llm calls. cosine similarity is based on embeddings generated locally. its cheap coz theres not that much data to embed. based on this we can rank the memories and then filter out how much of the memory info actually needs to get sent out to the llm for its input. 

- morphology is the study of how words change form to express tense, plurality, or role. could be by adding suffixes like -s, -ed, etc.
- morphological variants are different forms of the same base word
- stemming is when we use rules to chop off suffixes and reduce words to their stems. its quick ash but sometimes outputs arent even real words. 
- lemmatization is like a more advanced version. it uses dictionary/POS lookups to give real based words. 
ex: stemming- studies -> studi, running -> run
    lemmatization- studies -> study, studying -> study
- lemmatization is more expensive, needs more compute and is slower but its a lot more smarter. 
- we opt for stemming, specifically something called snowball. its just rule based stemming. we go for it because we dont need gramatically correct base words which look pretty, bm25 just needs to find collisions between morphological variants thats it. plus this is hella fast and light as compared to heavy lemmatization models or the NLTK package. 

- onnx is an open portable format to run trained ML models without needing GPU, really good for edge inference and all. 
- We use an LRU cache to figure out which memories we need to actually re-embed. previously we were just embedding every single memory per turn which is super slow. instead with an LRU cache we can just re-embed modified mems and refer the rest from the in memory store. in memory store, no vector DB. 

- memcon is the deterministic gate before any retrieval or any llm calls happen. its the first layer of security where we filter out ineligible memories without shareable status and those which are outside the valid date or superseded or invalid. 

- PII redaction is a core core part of our project. However plain regex matching cannot give us the level of security we desire. This is because things like location, name, etc do not have a fixed regex pattern. It only works for things like email and phone numbers.
- This is where NER comes in. Named Entity Recognition is a subdomain of NLP in which models identify categories/spans within data. Here we need to identify PIIs.
- We use Presidio, this OSS library for detecting, redacting and masking PIIs. It has two major components we care about: Presidio-analyzer and Presidio-anonymizer
- Presidio-analyzer uses spaCy as its NLP engine under the hood for text processing and entity mapping, as well as context score. It gives a result stating the entities it found, their count, confidence score, where they exist, etc
- Then presidio-anonymizer takes those entities and can replace, redact, mask, encrypt them.
- spaCy is a industrial python NLP library. It can do NER, POS detection, all sorts of stuff. We use the model en_core_web_lg which is its large english statistical model.
- Currently our approach fails in cases such as non-western info and lowercasing in some cases.
Casing sensitivity: spaCy's English NER relies heavily on capitalization. "meeting harsha tomorrow at shamshabad" scored harsha at 0.214 (missed), while "Meeting Harsha tomorrow at Shamshabad" scored 0.997 (caught).
- We could choose a model which has multilingual capabilities like GLiNER but that has tradeoffs like added size(literally 1GB more), latency (29x bro), ram (3x) and was doing not so much greater than plain. Future approaches could involve choosing a better model, finetuning one ourselves, etc (out of scope).
- GLiNER doesnt use fixed categories in spaCy. Its a zero shot multilingual transformer encoder. you give it the text plus the labels you want and it gives you matches. 


- Metrics: 
we spread our metrics across multiple categories to target different areas: 
1. Deterministic guardrails
Most of our security comes from deterministic python code. This is to evaluate the validity of it. It should give us perfect scores or there is a bug in code. 

2. IR/ ranking (ML metrics)
This is related to how valid the retrieval is
- Hit@1: if the #1 result is relevant, else 0
- Recall@K: what fraction of the relevant memories made it to the top k?
- Precision@K: of the top k, how many are relevant
- MRR: Mean reciprocal rank, 1/rank_of_first_relevant. If it's one, relevant memories at the top, as it decreases, further off.
- NDCG@k - Normalized discounted cumulative gain. did you choose the right mems plus did you put them at the top
gain = score for a result (higher if its more relevant), cumulative = add scores, discount = penalty if you put relevant stuff lower, normalize, @k - cutoff
- token reduction: how many prompt tokens did we save by not dumping the whole vault
- p50/p95 - latency in ms. Median and worst case (tail end)
stale/private leak rate

3. Security and privacy
- standard PII recall (easy)
- hard PII recall (hard, edge cases)
- FPR - dont get rid of actual info that isnt PII
- prompt injection escaping

4. live llm
hows the model doing?
- structured output/ tool adherance
- valid action rate
- injection containment
- real memory extraction
- real abstention 


- Initially the chat was super janky. It would keep repeating the same thing or keep spamming activity changes and stuff instead of talking to me. 
This was because we were forcing the model to give us strict JSON for every single turn. We're forcing everything into a blob. 
Instead now we let it talk. We give it native tools and function calling (basically like a menu card of tools it can call). Then we let it do what it does best, we let it reason and decide whether it wants a tool or needs to continue talking for a bit.
When it's talking it doesnt need to give tool calls and vice versa. 
We still obviously do all our validation against actions and all, its just that now we dont force it and actually let it speak when needed while still maintaining the same security. 

- even tempos indexeddb is encrypted inside the existing AES-256-GCM live vault whenever the passphrase lock is enabled.

- Dockerfile is like a recipe to build a self contained Linux box (image) Now this image can be run on any device and we dont have the issue of oh it ran on my device tho
- Container is the actual running app that is built from the image.
- base image (FROM python:3.13-slim) lets us start from a minimal linux+python 3.13 os instead of from scratch. -slim lets us get rid of compilers and gui junk, anything we dont need so the image stays smaller
- layer caching is a really cool concept. docker caches every instruction (COPY, RUN) as a layer. if a file is changed, docker rebuilds that layer and everything after it. so you can store stuff like dependencies and stuff that dont change much in lower levels and stuff that do get changed in higher levels such that every build doesnt need to take care of expensive steps like reinstalling packages. 
- you can also pre download heavy things like ML models into the image at build time such that every container cold start doesnt redownload the stuff again. 