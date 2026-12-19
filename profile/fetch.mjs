// Lê os dados públicos do GitHub (GraphQL) e salva em profile/data/github.json.
// Sem GITHUB_TOKEN: avisa e sai sem erro (o render usa dados de exemplo).
import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const cfg = JSON.parse(await fs.readFile(path.join(ROOT, 'profile/config.json'), 'utf8'));
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.log('GITHUB_TOKEN não definido: pulando o fetch. O render vai usar dados de exemplo.');
  process.exit(0);
}

async function gql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'profile-cards' },
    body: JSON.stringify({ query, variables })
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error(JSON.stringify(json.errors ?? json));
  return json.data;
}

const login = cfg.username;
const LEVELS = { NONE: 0, FIRST_QUARTILE: 1, SECOND_QUARTILE: 2, THIRD_QUARTILE: 3, FOURTH_QUARTILE: 4 };

const base = await gql(
  `query($login:String!){ user(login:$login){
    createdAt
    followers{ totalCount }
    pullRequests{ totalCount }
    issues{ totalCount }
    contributionsCollection{ contributionCalendar{ totalContributions weeks{ contributionDays{ date contributionCount contributionLevel } } } }
  } }`,
  { login }
);
const user = base.user;

// Commits: soma ano a ano desde a criação da conta.
let commits = 0;
const firstYear = new Date(user.createdAt).getUTCFullYear();
const thisYear = new Date().getUTCFullYear();
for (let y = firstYear; y <= thisYear; y++) {
  const d = await gql(
    `query($login:String!,$from:DateTime!,$to:DateTime!){ user(login:$login){ contributionsCollection(from:$from,to:$to){ totalCommitContributions } } }`,
    { login, from: `${y}-01-01T00:00:00Z`, to: `${y}-12-31T23:59:59Z` }
  );
  commits += d.user.contributionsCollection.totalCommitContributions;
}

// Repositórios próprios (sem forks): contagem, estrelas e linguagens.
let repos = 0, stars = 0, after = null;
const langs = new Map();
for (;;) {
  const d = await gql(
    `query($login:String!,$after:String){ user(login:$login){ repositories(ownerAffiliations:OWNER,isFork:false,first:100,after:$after){
      totalCount pageInfo{ hasNextPage endCursor }
      nodes{ stargazerCount languages(first:10,orderBy:{field:SIZE,direction:DESC}){ edges{ size node{ name } } } }
    } } }`,
    { login, after }
  );
  const r = d.user.repositories;
  repos = r.totalCount;
  for (const n of r.nodes) {
    stars += n.stargazerCount;
    for (const e of n.languages.edges) langs.set(e.node.name, (langs.get(e.node.name) ?? 0) + e.size);
  }
  if (!r.pageInfo.hasNextPage) break;
  after = r.pageInfo.endCursor;
}

const cal = user.contributionsCollection.contributionCalendar;
const out = {
  login,
  fetchedAt: new Date().toISOString(),
  totals: { commits, prs: user.pullRequests.totalCount, issues: user.issues.totalCount, stars, repos, followers: user.followers.totalCount },
  calendar: {
    total: cal.totalContributions,
    weeks: cal.weeks.map((w) => w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount, level: LEVELS[d.contributionLevel] ?? 0 })))
  },
  languages: [...langs.entries()].map(([name, size]) => ({ name, size })).sort((a, b) => b.size - a.size)
};

await fs.mkdir(path.join(ROOT, 'profile/data'), { recursive: true });
await fs.writeFile(path.join(ROOT, 'profile/data/github.json'), JSON.stringify(out, null, 2));
console.log(`Dados salvos: ${commits} commits, ${out.totals.prs} PRs, ${repos} repos.`);
