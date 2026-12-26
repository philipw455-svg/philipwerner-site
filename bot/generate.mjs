// Writes one new blog post with Claude, then rebuilds the blog.
// Picks the first topic in topics.json whose keyword no existing post uses.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, loadPosts, validate } from './build.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const postsDir = path.join(root, 'content', 'posts');

if (!process.env.ANTHROPIC_API_KEY) {
  console.log('ANTHROPIC_API_KEY is not set: skipping post generation, nothing changed.');
  process.exit(0);
}
const { default: Anthropic } = await import('@anthropic-ai/sdk');

// ---------- pick a topic ----------
const norm = s => s.trim().toLowerCase();
// read raw files too, so a post that fails validation still "uses" its keyword
const used = new Set(loadPosts(root).map(p => norm(p.keyword)));
if (fs.existsSync(postsDir)) for (const f of fs.readdirSync(postsDir).filter(f => f.endsWith('.json'))) {
  try { const k = JSON.parse(fs.readFileSync(path.join(postsDir, f), 'utf8')).keyword; if (typeof k === 'string') used.add(norm(k)); } catch {}
}
const topics = JSON.parse(fs.readFileSync(path.join(here, 'topics.json'), 'utf8'));
const topic = topics.find(t => !used.has(norm(t.keyword)));
if (!topic) { console.log('Every topic in bot/topics.json already has a post. Add more topics.'); process.exit(0); }
console.log(`Topic: ${topic.keyword} (${topic.area}, ${topic.industry})`);

// ---------- ask Claude ----------
const SYSTEM = `You write blog posts for Philip Werner, the business of Philip Werner, an AI systems integrator in Omaha, Nebraska. Philip connects the software small businesses already use (phones, inbox, calendar, QuickBooks, CRM, website) to AI that handles repetitive work. He also automates sales follow-up and internal tasks, sets up team communication systems and AI marketing (local blog posts and short video ads), and builds custom software when off-the-shelf tools don't fit. He meets owners in person, works at fixed prices, and builds everything inside the client's own accounts.

Readers are owners and managers of small businesses in the Omaha metro (Omaha, Council Bluffs, Bellevue, Papillion, La Vista, Ralston, Elkhorn, Gretna and nearby). They are busy, practical and skeptical of hype.

Write a genuinely useful post of 1,000 to 1,400 words:
- Plain English. Short paragraphs. Explain any technical term the first time you use it.
- Specific, practical steps an owner could act on this week, including what to set up, what to watch for, and what not to automate.
- Mention the local area naturally where it fits (seasons, the metro, driving between jobs); never stuff keywords. Use the primary keyword in the title and once or twice in the body, worded naturally.
- Write in first person as Philip where natural.
- Be honest. NEVER invent statistics, percentages, survey results, client names, case studies, testimonials, quotes, prices or results. If a number would help, describe how the owner can measure it themselves instead.
- End with a short, soft call to action inviting the reader to book a free walkthrough. No hard sell.

Format body_html with only these tags: h2, h3, p, ul, ol, li, strong, em, blockquote, and a (href starting with https:// or /). No h1, no inline styles, no attributes other than href. Do not repeat the title as a heading.
description: one sentence under 155 characters, written for the search result.
faq: 3 to 5 short questions an owner would actually ask about this topic, each with a 1 to 3 sentence answer.
reading_minutes: an honest estimate at about 230 words per minute.`;

const schema = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    description: { type: 'string' },
    keyword: { type: 'string' },
    area: { type: 'string' },
    industry: { type: 'string' },
    reading_minutes: { type: 'integer' },
    body_html: { type: 'string' },
    faq: {
      type: 'array',
      items: {
        type: 'object',
        properties: { q: { type: 'string' }, a: { type: 'string' } },
        required: ['q', 'a'],
        additionalProperties: false,
      },
    },
  },
  required: ['title', 'description', 'keyword', 'area', 'industry', 'reading_minutes', 'body_html', 'faq'],
  additionalProperties: false,
};

const client = new Anthropic();
const stream = client.beta.messages.stream({
  model: 'claude-opus-5-6',
  max_tokens: 64000,
  betas: ['server-side-fallback-2026-07-01'],
  fallbacks: 'default', // a refusal is retried server-side on a model picked by refusal category
  output_config: { effort: 'high', format: { type: 'json_schema', schema } },
  system: SYSTEM,
  messages: [{
    role: 'user',
    content: `Write the next post.\nPrimary keyword: ${topic.keyword}\nArea: ${topic.area}\nIndustry: ${topic.industry}\nAngle: ${topic.angle}\n\nReturn keyword, area and industry exactly as given.`,
  }],
});

let msg;
try { msg = await stream.finalMessage(); }
catch (e) {
  if (e instanceof Anthropic.AuthenticationError) console.error('Anthropic API key was rejected.');
  else if (e instanceof Anthropic.RateLimitError) console.error('Rate limited by the Anthropic API; try again later.');
  else if (e instanceof Anthropic.APIError) console.error(`Anthropic API error ${e.status}: ${e.message}`);
  else console.error('Generation failed:', e);
  process.exit(1);
}

if (msg.stop_reason !== 'end_turn') {
  // refusal, max_tokens, schema_enforcement_failed: the output can't be trusted, so nothing is written
  console.error(`No post written: stop_reason=${msg.stop_reason}`, msg.stop_details ?? '');
  process.exit(1);
}
const text = msg.content.filter(b => b.type === 'text').at(-1)?.text;
let out;
try { out = JSON.parse(text); } catch { console.error('Model output was not valid JSON; nothing written.'); process.exit(1); }

// ---------- write the post ----------
const kebab = s => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70).replace(/-+$/, '');
let base = kebab(out.title) || kebab(topic.keyword), slug = base;
const taken = new Set([...loadPosts(root).map(p => p.slug), ...(fs.existsSync(postsDir) ? fs.readdirSync(postsDir).map(f => f.replace(/\.json$/, '')) : [])]);
for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;

let description = out.description.trim();
if (description.length > 160) description = description.slice(0, 157).replace(/\s+\S*$/, '') + '…';

const post = {
  slug,
  title: out.title.trim(),
  description,
  date: new Date().toISOString().slice(0, 10),
  keyword: topic.keyword,
  area: topic.area,
  industry: topic.industry,
  reading_minutes: Math.max(1, Math.round(out.reading_minutes)),
  body_html: out.body_html,
  faq: out.faq,
};
const errs = validate(post);
if (errs.length) { console.error(`Generated post failed validation: ${errs.join(', ')}`); process.exit(1); }

fs.mkdirSync(postsDir, { recursive: true });
fs.writeFileSync(path.join(postsDir, `${slug}.json`), JSON.stringify(post, null, 2) + '\n');
console.log(`Wrote content/posts/${slug}.json: ${post.title}`);
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `title=${post.title.replace(/[\r\n]+/g, ' ')}\n`);

build(root);
