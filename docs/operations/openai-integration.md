# OpenAI sales summaries

Set `OPENAI_API_KEY` in the server environment. Optionally set `OPENAI_MODEL`
to a model available to your OpenAI project. The default is `gpt-4o-mini`.
Restart the API after changing the environment.

In the connected web app, select a business and branch, open AI Insights,
and choose **Generate summary**. The server sends 30-day sales totals and
the top five product names, quantities and revenues to OpenAI. Generation
is on demand and incurs API usage charges. The request sets `store: false`.

The summary is advisory and is not saved to the database. If the key is
missing or the provider is unavailable, the page offers a retry. Local
IndexedDB demo mode continues to use its existing deterministic insights.
