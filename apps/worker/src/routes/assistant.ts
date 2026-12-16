// In-game assistant (owner request 2026-12-16): answers questions about the game from the menu.
// Claude looks things up through the game's own read endpoints, called with the player's own token, so it sees exactly
// what the player may see (discovered species only, the owner exceptions for evolutions and recipes) and nothing more.
import Anthropic from '@anthropic-ai/sdk';
import { FIXED_RULES, GameError, isActive } from '@monster/shared';
import { loadGame } from '../game.ts';
import { ownedCharacter } from '../repo.ts';
import { rateLimit, type Router } from '../ctx.ts';
import { uuid } from '../http.ts';
import type { Env } from '../env.ts';

type Internal = (req: Request, env: Env) => Promise<Response>;

const MODEL = 'claude-opus-5-5';
const PER_MINUTE = 5;
const PER_DAY = 40;
const MAX_TURNS = 8; // tool rounds per question
const MAX_HISTORY = 12; // earlier messages the client may send
const MAX_TEXT = 600; // characters per question
const RESULT_CHARS = 14000; // per tool result

const SYSTEM = `あなたはオンラインRPG「生物進化ゲーム」のゲーム内案内AIです。プレイヤーの質問に日本語で、短く正確に答えます。
- 答えてよいのはこのゲームの内容（遊び方、ルール、種族、進化、スキル、アイテム、敵、地域、ダンジョン、プレイヤー自身のキャラクター）だけです。ゲームと関係のない質問には「ゲームに関する質問にだけ答えられます」と答えてください。
- 種族・アイテム・スキル・敵・地域・数値は必ずツールで調べてから答えます。ツールの結果にない情報を推測で作らないでください。分からなければ分からないと答えます。
- ツールで見えない情報（未発見の種族、行ったことのない地域など）は、存在するかどうかも含めて話さないでください。
- プレイヤーの今の状態（レベル、種族、所持品、ポイント）に関する質問では my_character を使います。
- 答えは画面の小さなパネルに出るので、要点を先に、必要なら短い箇条書きで。見出し・表・絵文字は使いません。`;

const RULES_TEXT = () => [
  `最大レベル ${FIXED_RULES.max_level}。Lv.${FIXED_RULES.evolution_unlock_level}で進化が解放される。`,
  `1レベルごとにステータスポイント${FIXED_RULES.stat_points_per_level}、スキルポイント${FIXED_RULES.skill_points_per_level}。`,
  '能力は HP・MP・攻撃・防御・魔法攻撃・魔法防御・速度・運 の8種。',
  '進化するとLv.1に戻り、能力の割り振りはリセット。スキルポイントで覚えたスキルと合成スキルは残る。進化素材以外の所持品は残る。',
  'スキルは何個でも覚えられ、装備は4枠。使うとMPとクールダウンを消費する。',
  '合成は2〜5個のスキルとレシピが必要。素材スキルは消費されず、失敗しても何も失わない。',
  '戦闘は手動。攻撃・回避・スキル4枠で戦う。自動攻撃はない。',
  'パーティは最大4人で経験値は均等に分配。ドロップは先に拾った人のもの。',
  'PvPはON/OFFを切り替えられる。決闘は罰則なし。フレンドは100人まで。',
  '死亡すると習得スキルのうち1つをランダムに失う。復活アイテムは「完全再生の核」。',
  '忘却の水（エリアボスから10%で入手）で能力ポイントの割り振りを戻せる（拠点で使用）。',
].join('\n');

const TOOLS: Anthropic.Beta.BetaTool[] = [
  { name: 'game_rules', description: 'ゲームの基本ルール（レベル、ポイント、進化、スキル、戦闘、パーティ、死亡）を返す。', input_schema: { type: 'object', properties: {} } },
  { name: 'my_character', description: '質問しているプレイヤーのキャラクター（種族、レベル、能力、割り振り、未使用ポイント、地域、装備スキル）を返す。', input_schema: { type: 'object', properties: {} } },
  { name: 'my_inventory', description: 'プレイヤーの所持品。q で名前の絞り込み。', input_schema: { type: 'object', properties: { q: { type: 'string' } } } },
  { name: 'my_evolutions', description: '今の種族から進化できる先と、その条件・必要アイテム・達成状況。', input_schema: { type: 'object', properties: {} } },
  { name: 'my_skills', description: 'プレイヤーが覚えているスキルと装備。', input_schema: { type: 'object', properties: {} } },
  { name: 'learnable_skills', description: 'スキルポイントで覚えられるスキルを名前で検索（必要SP・効果）。', input_schema: { type: 'object', properties: { q: { type: 'string', description: 'スキル名の一部' } }, required: ['q'] } },
  { name: 'recipes', description: '合成レシピを検索（完成スキル・使用スキル・条件・所持状況）。', input_schema: { type: 'object', properties: { q: { type: 'string', description: 'スキル名の一部' } }, required: ['q'] } },
  { name: 'bestiary', description: '図鑑。q なしで発見済み種族の一覧、species_id 指定で詳細（能力、生息地、出会える場所、ドロップと確率、進化）。', input_schema: { type: 'object', properties: { q: { type: 'string', description: '種族名の一部（一覧の絞り込み）' }, species_id: { type: 'string' } } } },
  { name: 'item_info', description: 'アイテムを名前で検索し、説明・効果と、落とす敵（発見済みの種族のみ）と確率を返す。', input_schema: { type: 'object', properties: { q: { type: 'string', description: 'アイテム名の一部' } }, required: ['q'] } },
  { name: 'world_map', description: '行ったことのある地域と、地域どうしのつながり。', input_schema: { type: 'object', properties: {} } },
  { name: 'dungeons', description: '入れるダンジョンの一覧（場所・階数・到達階）。', input_schema: { type: 'object', properties: {} } },
];

export function registerAssistantRoutes(r: Router, internal: Internal) {
  r.add('POST', '/api/v1/assistant', async (c) => {
    const user = await c.user();
    const acc = await c.account();
    const b = await c.body();
    const charId = uuid(b.character_id, 'キャラクター');
    await ownedCharacter(c.db, charId, user.id);
    if (!c.env.ANTHROPIC_API_KEY) throw new GameError('TEMPORARY_UNAVAILABLE', 'AIはまだ設定されていません（運営がAPIキーを設定すると使えます）');
    const question = typeof b.question === 'string' ? b.question.trim() : '';
    if (!question || question.length > MAX_TEXT) throw new GameError('VALIDATION_ERROR', `質問は1〜${MAX_TEXT}文字で入力してください`);
    const history: Anthropic.Beta.BetaMessageParam[] = [];
    if (Array.isArray(b.history)) {
      for (const h of b.history.slice(-MAX_HISTORY)) {
        const role = (h as { role?: unknown }).role, text = (h as { text?: unknown }).text;
        if ((role === 'user' || role === 'assistant') && typeof text === 'string' && text.trim()) history.push({ role, content: text.slice(0, 2000) });
      }
    }
    while (history.length && history[0]!.role !== 'user') history.shift();
    await rateLimit(c, 'assistant_min', user.id, PER_MINUTE, 60);
    await rateLimit(c, 'assistant_day', user.id, PER_DAY, 86400);

    const auth = c.req.headers.get('authorization') ?? '';
    const base = new URL(c.req.url).origin;
    const get = async (path: string): Promise<string> => {
      const res = await internal(new Request(base + path, { headers: { authorization: auth } }), c.env);
      const text = await res.text();
      return text.length > RESULT_CHARS ? text.slice(0, RESULT_CHARS) + '…（以下省略。条件を絞って再検索してください）' : text;
    };
    const enc = encodeURIComponent;
    const run = async (name: string, input: Record<string, unknown>): Promise<string> => {
      const q = typeof input.q === 'string' ? input.q.slice(0, 40) : '';
      switch (name) {
        case 'game_rules': return RULES_TEXT();
        case 'my_character': return get(`/api/v1/characters/${charId}`);
        case 'my_inventory': return get(`/api/v1/characters/${charId}/inventory?q=${enc(q)}`);
        case 'my_evolutions': return get(`/api/v1/characters/${charId}/evolutions`);
        case 'my_skills': return get(`/api/v1/characters/${charId}/skills`);
        case 'learnable_skills': return get(`/api/v1/characters/${charId}/skills/learnable?q=${enc(q)}&limit=20`);
        case 'recipes': return get(`/api/v1/characters/${charId}/recipe-book?q=${enc(q)}&limit=20`);
        case 'bestiary': {
          const sid = typeof input.species_id === 'string' ? input.species_id : '';
          if (sid) return get(`/api/v1/bestiary/${enc(sid)}?character_id=${charId}`);
          return get(`/api/v1/bestiary?q=${enc(q)}`);
        }
        case 'item_info': return itemInfo(q);
        case 'world_map': return get(`/api/v1/world/atlas?character_id=${charId}`);
        case 'dungeons': return get(`/api/v1/dungeons?character_id=${charId}`);
        default: return 'unknown tool';
      }
    };
    const itemInfo = async (q: string): Promise<string> => {
      if (!q) return '[]';
      const game = await loadGame(c.db);
      const content = game.content;
      const found = (acc.records as { discovered_species?: string[] }).discovered_species ?? [];
      const known = new Set(found);
      const out = [];
      for (const it of content.item.values()) {
        if (!it.display_name.includes(q) || !isActive(content, 'item', it.item_id)) continue;
        const droppers = [];
        for (const e of content.enemy.values()) {
          if (!known.has(e.species_id) || !isActive(content, 'enemy', e.enemy_id)) continue;
          const d = e.drops.find((x) => x.item_id === it.item_id);
          if (d) droppers.push({ enemy: e.display_name, chance_percent: Math.round(d.chance * 1000) / 10, type: d.type });
        }
        out.push({ name: it.display_name, description: it.description, category: it.category, rarity: it.rarity, dropped_by: droppers.slice(0, 20) });
        if (out.length >= 8) break;
      }
      return JSON.stringify(out);
    };

    const client = new Anthropic({ apiKey: c.env.ANTHROPIC_API_KEY, ...(c.env.ANTHROPIC_BASE_URL ? { baseURL: c.env.ANTHROPIC_BASE_URL } : {}) });
    const messages: Anthropic.Beta.BetaMessageParam[] = [...history, { role: 'user', content: question }];
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      let res: Anthropic.Beta.BetaMessage;
      try {
        res = await client.beta.messages.create({
          model: MODEL,
          max_tokens: 8000,
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          output_config: { effort: 'low' },
          system: SYSTEM,
          tools: TOOLS,
          messages,
        });
      } catch (e) {
        if (e instanceof Anthropic.RateLimitError) throw new GameError('RATE_LIMITED', 'AIが混み合っています。少し待ってからもう一度お試しください');
        if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new GameError('TEMPORARY_UNAVAILABLE', 'AIの設定に問題があります（運営に連絡してください）');
        if (e instanceof Anthropic.APIError) throw new GameError('TEMPORARY_UNAVAILABLE', 'AIが応答できませんでした。もう一度お試しください');
        throw e;
      }
      if (res.stop_reason === 'refusal') return { answer: 'その質問には答えられません。ゲームに関する質問をしてください。' };
      const toolUses = res.content.filter((x): x is Anthropic.Beta.BetaToolUseBlock => x.type === 'tool_use');
      if (res.stop_reason !== 'tool_use' || !toolUses.length) {
        const text = res.content.filter((x): x is Anthropic.Beta.BetaTextBlock => x.type === 'text').map((x) => x.text).join('').trim();
        return { answer: text || '答えを用意できませんでした。質問を変えてもう一度お試しください。' };
      }
      messages.push({ role: 'assistant', content: res.content });
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const t of toolUses) {
        let content: string, isError = false;
        try { content = await run(t.name, (t.input ?? {}) as Record<string, unknown>); } catch { content = '取得に失敗しました'; isError = true; }
        results.push({ type: 'tool_result', tool_use_id: t.id, content, is_error: isError });
      }
      messages.push({ role: 'user', content: results });
    }
    return { answer: '調べることが多すぎて答えをまとめられませんでした。質問を短く分けてもう一度お試しください。' };
  });
}
