Personal Tracker — Product & Learning Blueprint
Version 2.1

1. Project Overview
We’re building a personal, local-first habit tracker: a minimal application for grouping habits into areas, planning named tasks under habits, logging daily activity, and reviewing consistency and measurements over time. Hevy informs functional structure and per-item history, not visual styling.
This project has two objectives:
Product objective: Build something genuinely useful that I can use daily to record habits and understand how consistently I follow them across areas of life.
Learning objective: Use the development process to become a better software and AI engineer. I want to understand the systems I’m building, gain practical experience with engineering concepts, and use the application as a foundation for experimenting with AI features.
These objectives are equally important, but they should not interfere with each other. The application should remain simple and useful even if certain learning experiments never make it into the final product.
 
⸻
 
Part I — Product Objective
2. What We’re Building
A mobile-first PWA, primarily for iPhone, with a responsive desktop experience.
The application should be:
	•	Minimal and quick to interact with.
	•	Flexible and customizable.
	•	Local-first, with offline functionality.
	•	Designed around user-owned data.
	•	Free from unnecessary productivity mechanics.
The guiding philosophy:
Choose what to track. Log it simply at the end of the day. Review the record when you want.
Schedules help organize expected habits, but missed days are not failures. No forced streaks, productivity scores, or guilt.
3. Core Features
The application has three main sections:
Today
The end-of-day logging workspace.
	• Habits are grouped by area.
	• A habit is recorded as done/not done or as one numeric value with a unit.
	• A numeric value can be below target and still be a valid log.
	• Optional notes can be attached to a habit or dated log.
	• Users can create multiple named tracking tasks linked to one habit for a date and complete them individually, or log the habit directly.
	• Past dates can be inspected and their logs added, edited, or deleted.
	• Daily notes for each area remain available for context.
Tracking tasks are specific to habit tracking, not a general to-do or reminders list. Their optional names and completion states stay in the selected day's record. Metrics show habit-level results: numeric task values and an optional direct value add up to the day's total, and consistency counts the day once.
Metrics
A dedicated analytics section.
	• Area summaries list the habits within each area.
	• Individual habit details show dated values, logging consistency, optional target attainment, and trends.
	• Weekly, monthly, yearly, and longer-term history.
	• Weekly-frequency habits show quota progress (for example, 2 of 3), not daily missed states.
	• Unlike habits and units are never combined into one area score.
Manage
Application configuration.
	• Suggested or custom areas, with no habits created unless selected.
	• Habits configured as done/not done or numeric with a unit.
	• Schedules: every day, selected days, times per week, or no schedule.
	• Optional numeric targets: minimum or range.
	• Settings for light/dark theme and global accent color.
	• Data export, import, and future synchronization settings.

Goals, milestones, AI reviews, and broader goal assessment are later-stage ideas, not part of the current product scope.
4. Data and Technical Direction
Initial direction:
	•	React + TypeScript.
	•	Mobile-first PWA.
	•	Local database using IndexedDB.
	•	Clean separation between UI, application logic, and data access.
	•	Responsive charts and visualizations.
	•	Static hosting initially.
Architecture principle: Local data is the source of truth. The application should work offline and save changes locally. Multi-device synchronization and encryption can be introduced later without prematurely building a complex sync system.
Core data entities:
	• Areas and habit definitions.
	• Dated direct habit logs (one direct log per habit per date).
	• Multiple named tracking tasks linked to habits, with individual completion and values.
	• Daily area notes and optional habit/log notes.
	• Theme and accent preferences.
Preserve historical records when areas or habits are renamed or archived.
5. Product Development Priorities
	1. Make areas, habits, end-of-day logging, tracking tasks, notes, and history useful.
	2. Add per-habit metrics and improve daily and setup flows.
	3. Improve reliability and preserve existing local records through a deliberate migration.
	4. Introduce backup and multi-device sync.
	5. Revisit goals, milestones, and AI features only when the core product and its data are ready.
The initial application must be useful without AI.
 
⸻
 
Part II — Learning Objective
6. What I Want to Get Out of This
I don’t want to simply vibe-code an application and end up with a codebase I cannot understand.
I want to become comfortable with:
	•	Building complete software applications.
	•	Designing databases and application architecture.
	•	Working with APIs, persistence, and backend systems.
	•	Debugging, testing, and deploying software.
	•	Building LLM-powered applications.
	•	Implementing RAG and retrieval systems.
	•	Designing tool-calling workflows and AI agents.
	•	Evaluating and improving AI systems.
This project should act as a practical engineering environment that complements my existing ML/AI study plan.
It should not replace my independent learning of ML, Transformers, PyTorch, or DSA.
7. How This Connects to My Existing Learning Plan
I already have several learning priorities and projects. This application should complement them rather than become a reason to abandon them.
A. Software Engineering Foundations
Learn through building the tracker:
	•	React and TypeScript.
	•	Database design and SQL.
	•	Frontend/backend architecture.
	•	APIs and HTTP.
	•	Local persistence.
	•	Authentication fundamentals.
	•	Testing, debugging, Git, and deployment.
These are the foundations I need to build and maintain actual applications.
I should learn concepts as they become relevant instead of studying entire frameworks in isolation.
B. LLM and AI Engineering
This is where the tracker becomes particularly useful.
Learn through the tracker:
	•	LLM API integration.
	•	Prompt engineering and structured outputs.
	•	Context engineering.
	•	Tool/function calling.
	•	Model selection and routing.
	•	Error handling, cost, and latency optimization.
These concepts can be explored through future features such as AI-generated weekly reviews and questions about personal goals or activities.
C. RAG and Retrieval
This connects directly to my existing RAG from Scratch / semantic search project.
The tracker will eventually contain activity logs, notes, goals, and plans. These provide a practical dataset for experimenting with retrieval.
Concepts to apply:
	•	Embeddings and vector search.
	•	Chunking and metadata.
	•	Semantic search.
	•	Keyword and hybrid retrieval.
	•	Reranking.
	•	Context construction.
	•	Retrieval evaluation.
I should implement and experiment with the retrieval pipeline myself rather than letting Codex generate the entire system.
D. Agents and Tool Calling
This builds on my AI engineering learning.
The tracker offers a natural use case for controlled AI tools.
For example, an AI assistant could access:
	•	get_activity_summary
	•	get_goal_progress
	•	compare_periods
	•	search_notes
A user could ask whether they’re making progress on a particular goal. The model would retrieve relevant information through these tools and generate an evidence-based response.
Concepts to learn:
	•	Function calling.
	•	Tool schemas.
	•	Multi-step workflows.
	•	Context selection.
	•	Agent fundamentals.
	•	Guardrails and controlled access.
The model should have read-only access to personal records. It must not autonomously modify logs or goals.
E. Evaluation and Production AI
A major learning objective is moving beyond making AI responses look impressive.
Learn through the tracker:
	•	Evaluation datasets.
	•	Retrieval precision and recall.
	•	Hallucination and groundedness testing.
	•	Tracing and observability.
	•	Token usage, cost, and latency.
	•	Caching and optimization.
	•	Reliability and regression testing.
The goal is to build AI features whose quality can be measured and improved.
 
⸻ 
Part III — Working With Codex

9. AI-Assisted Development Strategy
I want to use Codex heavily to accelerate development, but deliberately retain ownership of the important engineering decisions and learning-critical components.
Codex can handle heavily
	•	Project scaffolding and boilerplate.
	•	Basic UI components and styling.
	•	Repetitive CRUD functionality.
	•	Forms and navigation.
	•	Routine frontend implementation.
	•	Basic chart integration.
	•	Test scaffolding and documentation.
I don’t need to manually write every repetitive component.
Work collaboratively
	•	Database schema and relationships.
	•	Application architecture.
	•	Local persistence.
	•	API design.
	•	Authentication and synchronization.
	•	Error handling and validation.
	•	Testing strategy.
	•	Security and deployment.
Codex can propose and implement solutions, but should explain significant decisions and trade-offs.
I should do the heavy lifting
	•	Understanding the database and data flow.
	•	Important queries and business logic.
	•	Debugging unfamiliar code.
	•	Implementing embeddings and retrieval.
	•	Designing chunking and search strategies.
	•	Context engineering.
	•	Tool calling and agent workflows.
	•	Building evaluation datasets.
	•	Measuring and improving AI performance.
For these components, I should attempt the implementation myself, use Codex for guidance and review, and understand the final solution.
10. Rules for Codex
These instructions apply throughout development.
	1.	Work incrementally. Never generate the entire application in one go. Break features into small, testable changes.
	2.	Explain important decisions. Before introducing major dependencies, abstractions, or architectural patterns, explain what they do, why they’re needed, and what alternatives exist.
	3.	Don’t hide complexity. For important components, explain their responsibilities, inputs, outputs, data flow, and failure cases.
	4.	Let me attempt learning-critical work. Explain the concept, break down the problem, and let me implement it before providing a complete solution where practical.
	5.	Keep changes scoped. Avoid unnecessary rewrites, dependencies, abstractions, and modifications to unrelated files.
	6.	Test functionality. A feature isn’t complete just because it compiles or looks correct. Test normal usage, edge cases, persistence, and relevant failures.
	7.	Keep the codebase understandable. Use clear naming, modularity, and documentation where useful. I should be able to navigate and debug the project independently.
	8.	Summarize learning milestones. At the end of meaningful features, briefly explain what was built, the concepts involved, important decisions, and what I should now understand.
I don’t need a lecture for every UI component. Explanations should be proportional to the learning value of the work.
 
⸻
 
Part IV — Guiding Principles
11. Non-Negotiable Principles
	•	Product first: The tracker must remain useful without AI.
	•	Learn while building: Don’t turn development into passive tutorial-following.
	•	Delegate repetition, understand complexity: Use Codex to move faster without surrendering engineering understanding.
	•	Build incrementally: Prefer a working, maintainable application over an ambitious unfinished architecture.
	•	Learn with purpose: Introduce technologies when they solve an actual problem.
	•	Measure AI quality: Don’t judge AI systems solely by how convincing their responses sound.
	•	Preserve user control: Personal data should remain private, exportable, and under the user’s control.
	•	Keep existing priorities alive: Continue ML, Transformers, PyTorch, RAG, and DSA learning independently.
12. Definition of Success
Product success: I have a polished tracker that I genuinely use, which makes logging and reviewing my life easier.
Learning success: I can explain the architecture, understand the important code, debug the application, and independently implement its key engineering and AI components.
Career success: I have a substantial portfolio project demonstrating practical software engineering and AI engineering skills—not just an application assembled through generated code.
The ultimate objective: Build something useful while becoming an engineer capable of designing, building, understanding, and improving complex software and AI systems.
