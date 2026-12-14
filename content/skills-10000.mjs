// 資料20「スキル大規模資料10000種」: 100 系統 x 50 SP skills + 5000 recipe skills, stored as compact skill_pack records
// (expanded by packages/shared/src/content/packs.ts). Source rows: content/data/skills20.json (extracted from the xlsx).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
// 系統 -> game element (the material's 100 系統 are mapped to the nearest of the game's 35 elements)
export const SYSTEM_ELEMENT = {
  火属性: 'fire', 水属性: 'water', 地属性: 'earth', 風属性: 'wind', 雷属性: 'thunder', 氷属性: 'ice', 植物属性: 'plant', 鉱物属性: 'rock',
  光属性: 'light', 闇属性: 'dark', 星属性: 'space', 月属性: 'dark', 陽属性: 'light', 幻属性: 'chaos', 音属性: 'wind', 毒属性: 'poison',
  聖属性: 'holy', 冥属性: 'death', 磁力属性: 'metal', 結晶属性: 'crystal', 泡属性: 'water', 砂属性: 'sand', 潮属性: 'water', 菌属性: 'corrosion',
  生命属性: 'life', 霊属性: 'curse', 金属属性: 'metal', 蒸気属性: 'water', 振動属性: 'earth', 重力属性: 'gravity', 空間属性: 'space', 時間属性: 'time',
  夢属性: 'chaos', 記憶属性: 'time', 本能属性: 'beast', 進化属性: 'creation', 共生属性: 'life', 捕食属性: 'beast', 甲殻属性: 'insect', 飛翔属性: 'wind',
  水棲属性: 'water', 乾燥属性: 'sand', 寒冷属性: 'ice', 森林属性: 'plant', 草原属性: 'plant', 洞窟属性: 'rock', 火山属性: 'fire', 深海属性: 'water',
  気象属性: 'thunder', 極光属性: 'light', 無属性: 'none', 溶岩属性: 'fire', 珊瑚属性: 'water', 真珠属性: 'crystal', 水晶属性: 'crystal', 琥珀属性: 'crystal',
  翡翠属性: 'crystal', 黒曜属性: 'rock', 白銀属性: 'metal', 黄金属性: 'metal', 銅属性: 'metal', 硝子属性: 'crystal', 磁鉄属性: 'metal', 綿毛属性: 'wind',
  羽根属性: 'wind', 鱗属性: 'beast', 牙属性: 'beast', 花属性: 'plant', 蔦属性: 'plant', 胞子属性: 'poison', 樹液属性: 'plant', 雨属性: 'water',
  雹属性: 'ice', 雪華属性: 'ice', 霜属性: 'ice', 旋風属性: 'wind', 突風属性: 'wind', 気泡属性: 'water', 渦潮属性: 'water', 深淵属性: 'void',
  泡影属性: 'void', 残光属性: 'light', 閃光属性: 'light', 燐光属性: 'light', 影絵属性: 'dark', 幻燈属性: 'light', 夢喰属性: 'demon', 符文属性: 'blessing',
  魔紋属性: 'demon', 古代属性: 'eternity', 原初属性: 'creation', 虚無属性: 'void', 混沌属性: 'chaos', 秩序属性: 'divine', 因果属性: 'fate', 運命属性: 'fate',
  生命樹属性: 'life', 精霊属性: 'blessing', 妖精属性: 'blessing', 幻獣属性: 'beast',
};
// physical 系統 scale with 攻撃, all others with 魔法攻撃
const PHYSICAL = new Set(['地属性', '鉱物属性', '振動属性', '本能属性', '捕食属性', '甲殻属性', '飛翔属性', '金属属性', '鱗属性', '牙属性', '洞窟属性', '黒曜属性', '白銀属性', '黄金属性', '銅属性', '磁鉄属性', '幻獣属性']);
export const RC_PACK_SIZE = 200;

export function buildSkillPacks(status = 'review') {
  const src = JSON.parse(readFileSync(join(here, 'data', 'skills20.json'), 'utf8'));
  const bySystem = new Map();
  for (const r of src.sp) {
    const [no, name, system, cls, grade, sp, target, desc, dur, cd, value, radius, cond] = r;
    if (!bySystem.has(system)) bySystem.set(system, []);
    bySystem.get(system).push([no, name, cls, grade, sp, target, desc, dur, cd, value, radius, cond]);
  }
  const recs = [];
  let i = 0;
  for (const [system, rows] of bySystem) {
    i++;
    const element = SYSTEM_ELEMENT[system];
    if (!element) throw new Error(`no element for ${system}`);
    recs.push({ kind: 'skill_pack', id: `pack_sp20_${String(i).padStart(3, '0')}`, status, data: { pack_id: `pack_sp20_${String(i).padStart(3, '0')}`, type: 'sp', system, element, scaling: PHYSICAL.has(system) ? 'attack' : 'magic_attack', rows } });
  }
  for (let k = 0; k < src.rc.length; k += RC_PACK_SIZE) {
    const id = `pack_rc20_${String(k / RC_PACK_SIZE + 1).padStart(3, '0')}`;
    recs.push({ kind: 'skill_pack', id, status, data: { pack_id: id, type: 'recipe', rows: src.rc.slice(k, k + RC_PACK_SIZE) } });
  }
  return recs;
}
