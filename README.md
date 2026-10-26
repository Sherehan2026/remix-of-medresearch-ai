# MedResearch AI

Build a professional web application called MedResearch AI, an AI-powered medical research assistant for doctors, medical students, and researchers across all medical specialties.



IMPORTANT: Build the application in small, manageable stages. Start with the core interface and a fully functional PubMed search. Do not attempt to implement every feature at once.



STAGE 1 — CORE APPLICATION



1. Design a modern, professional, responsive web application that works on mobile phones and computers.

2. Use English for the interface, with a white background, dark navy blue, and teal accents.

3. Create a clean dashboard with four main sections:

   - Search Studies

   - Compare Evidence

   - Research Planner

   - Saved References



STAGE 2 — REAL PUBMED SEARCH



1. Integrate the official PubMed E-utilities API to search for real scientific publications.

2. Allow users to enter a medical research topic or question.

3. Retrieve actual publications from PubMed and display:

   - Study title

   - Authors

   - Publication year

   - Journal

   - Abstract when available

   - PMID

   - DOI when available

   - Direct link to the original PubMed record

4. Include loading indicators, error handling, and helpful messages when no results are found.

5. Never generate fake studies or citations.

6. The search must work without requiring a paid API subscription.



STAGE 3 — RESEARCH TOOLS



Create initial interfaces for:

- Comparing selected studies.

- Planning a research question and outlining research objectives.

- Saving references and formatting citations in Vancouver style.



Clearly identify any features that are not yet functional. Do not pretend that AI summaries or comparisons work unless they are implemented.



ETHICAL REQUIREMENTS



The application assists scientific research but must not fabricate evidence, invent references, or misrepresent AI-generated content as published findings. It should help researchers prepare their own work rather than generate a complete paper for submission as their original work.



TECHNICAL REQUIREMENTS



- Build a working application, not merely a static mockup.

- Keep the architecture simple.

- Use free services wherever possible.

- Do not require paid AI APIs.

- Prioritize a functioning PubMed search before adding complex features.



Begin with Stage 1 and Stage 2. Test the search functionality and fix errors before proceeding.

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/4810a04c-0fff-52b7-9b97-1e23cf7c75ca).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
