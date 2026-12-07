// Sends each query to Railway's API without a token: a query the schema rejects answers with a validation error
// ("Cannot query field ..."), a valid one only with "Not Authorized". Run by hand: node tests/validate-queries.mjs
import * as q from "../src/railway.ts";

const queries = {
  PROJECT_TOKEN_QUERY: [q.PROJECT_TOKEN_QUERY, undefined],
  PROJECT_QUERY: [q.PROJECT_QUERY, { id: "00000000-0000-0000-0000-000000000000" }],
  FIRST_PROJECT_QUERY: [q.FIRST_PROJECT_QUERY, undefined],
  DEPLOYS_QUERY: [q.DEPLOYS_QUERY, { e: "00000000-0000-0000-0000-000000000000" }],
  MONEY_QUERY: [q.MONEY_QUERY, { p: "00000000-0000-0000-0000-000000000000" }],
  METRICS_QUERY: [q.METRICS_QUERY, { p: "x", e: "y", s: new Date().toISOString() }],
};
for (const [name, [query, variables]] of Object.entries(queries)) {
  const res = await fetch(q.ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json();
  console.log(name, res.status, JSON.stringify(body.errors?.map((e) => e.message) ?? body.data).slice(0, 200));
}
