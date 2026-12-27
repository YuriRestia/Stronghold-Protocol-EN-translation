// shared/modZ.js — (Fish Edition) Mod Z and Mod W: custom modules for 自选 operators that the official game never
// buffed (fish-edition/operator-mod-z/*.md, Fish's designs). A cheat of the Custom Lobby Modifications (shared/rules.js
// `modZ`): the modules are always in a pick's module list (the loadout is set outside a room), and a room without the
// rule fields a pick naming one with the operator's first module instead, or none when it has no other (shared/diy.js
// modZFallbackPicks, server/match/player/diy.js setDiy).
//
// A module here is a record of the same shape as data/backups.json `forms[k].modules[]` (tools/build-data.mjs): `attr`
// adds to the stats, `traitOverride` is the form's own trait (its `bb` unchanged, so every kit reads the trait it always
// did) with the module's text appended (the 特性追加 line the loadout shows), no talent changes. Every effect beyond the
// stats is the sim's (server/sim/content/modZ.js), keyed by the module id. Bonds a module grants (`bonds`) are added to
// the elite record by shared/diy.js diyRecordOf. The same module at both stages (tier 5: stage 1, tier 6: stage 3)
// [DRAFT: Fish's texts name one set of numbers].
//
// DRAFT (2026-11-13): every Mod Z / W of fish-edition/operator-mod-z, for the code-compatibility check Fish asked for
// ("draft the mod z/w all together first even if we can't test them thoroughly right now"). Placeholder art: no icon
// file exists, so the loadout's badge shows the type letter (ui/loadoutSections.js ModuleGlyph).

import { t, N_, getLang } from './i18n.js';

/** Module ids start with this (the protocol's id pattern; never an official uniequip_NNN id). */
export const MODZ_PREFIX = 'uniequip_fish';

/**
 * The modules, by operator. `kind` Z / W; `type` the module type shown (the operator's branch code + -Z / -W);
 * `attr` the stat bonus (backups `attr` keys: maxHp, atk, def, res, aspd …); `bonds` the alliances it grants (replacing
 * 协防干员 `emptyShip`); `name` / `desc` msgids (Chinese; public/i18n/*.json translate them).
 */
export const MODZ = Object.freeze([
  { charId: 'char_2012_typhon', code: 'typhon', kind: 'Z', type: 'SIE-Z', attr: { maxHp: 300 }, bonds: ['preciShip'],
    name: N_('提丰的Z型调整'), desc: N_('获得【精准】盟约身份\n自动平衡攻击力与攻击速度（攻击力+1%视为攻击速度+1；攻击速度最多+500，超出部分保留为攻击力）\n部署10秒后攻击速度+100\n每场战斗中第一次技能结束后，立即获得满额技力') },
  { charId: 'char_2012_typhon', code: 'typhon', kind: 'W', type: 'SIE-W', attr: { maxHp: 300, atk: 150, aspd: 10 },
    name: N_('提丰的W型调整'), desc: N_('攻击使目标<$ba.cold>寒冷</>\n若目标已<$ba.frozen>冻结</>，改为使其周围1格内的所有敌人碎冰：解除<$ba.frozen>冻结</>，<$ba.stun>晕眩</>4秒并使其受到的物理伤害+40%，持续4秒\n非首领回合、非联防阶段：本回合最先倒下的30名敌人会重新加入敌潮（从各自路线的起点出发），重新加入的敌人最大生命+100%、攻击力-70%，漏怪时不扣除生命值，不会传递到联防阶段，也不提供赏金') },

  { charId: 'char_2012_typhon', code: 'typhon', kind: 'V', type: 'SIE-V', attr: { maxHp: 200, atk: 150, aspd: 20 }, layerAllow: { own: 8 }, bonds: ['kjeragShip'],
    name: N_('提丰的V型调整'), desc: N_('获得【谢拉格】盟约身份。\n<获得时（精英）或晋升时> 获得1次特殊刷新：本次刷新提供3名干员供选择，优先刷新出凛御银灰 > 【谢拉格】干员 > 其他干员。\n技能期间，<$ba.liftoff>起飞</>。\n联动效果在对应干员在场时生效。联防阶段与最终攻势中，提丰可以与友方半场的干员联动。有多名相同干员时，提丰与全部联动，但只获得一次加成。联动赋予的盟约身份计入盟约人数，不是永久的，只在战斗中有效，休整期无效。它们可以激活原本未激活的盟约，或激活更高人数的效果。\n联动：凛御银灰。提丰与凛御银灰获得【奥术】与【灵巧】盟约身份。提丰的伤害类型变为法术。提丰的三技能箭雨增加3支箭。战斗开始时提丰获得4个<印记>。\n联动：圣聆初雪。提丰与圣聆初雪获得【精准】与【坚守】盟约身份。提丰的每次命中（三技能的每支箭也算）额外造成攻击力5%的<$ba.dt.burning>灼燃损伤</>，每次攻击为圣聆初雪回复3点技力（三技能的一轮箭雨算一次攻击，协同攻击同理）。战斗开始时提丰获得2个<印记>。\n联动：锏。提丰与锏获得【突袭】与【不屈】盟约身份。任意【谢拉格】干员开启技能时（包括联防阶段与最终攻势中友方半场的干员），提丰会尝试在其攻击范围内进行协同攻击，射出一轮箭雨（与她三技能的效果相同）。战斗开始时提丰获得2个<印记>。\n<印记>：提丰发射三技能箭雨时（包括协同攻击），会尝试消耗1个印记，使提丰所有已激活的盟约层数+1。印记数每回合恢复为初始数量。') },
  // Kal'tsit Esperanta has no official module at all: `anyForm` lets withModZ add hers to a form without modules. `keepAssist`: her
  // 协防干员 (emptyShip) stays beside the granted alliances; `grants`: how many more alliances an obtained / promoted elite gains
  // (the highest-stacked active ones she is not in: PlayerState.grantModZBonds); the DR and the starting SP are the sim's.
  { charId: 'char_1052_kalts2', code: 'kalts2', kind: 'Z', type: 'WAT-Z', attr: {}, bonds: ['visiShip'], keepAssist: true, grants: 3, anyForm: true,
    name: N_('凯尔希·思衡托的Z型调整'), desc: N_('获得【远见】盟约身份，并保留协防干员盟约身份\n受到的物理与法术伤害降低50%\n当她成为精锐干员时（直接获得精锐、三合一合成，或由普通干员晋升），永久加入你场上已生效（加成已开启）、她尚未加入、层数最多的至多3个盟约（层数从高到低），直到她被出售\n每场战斗开始时，她自己和你场上所有与她至少共享一个盟约的干员，技力+10') },
  { charId: 'char_197_poca', code: 'poca', kind: 'Z', type: 'SIE-Z', attr: { atk: 700 }, bonds: ['preciShip'],
    name: N_('早露的Z型调整'), desc: N_('获得【精准】盟约身份\n标记受到自身伤害的敌人\n技能结束时，技能期间每有1名被标记的敌人倒下，回复17点技力') },
  { charId: 'char_416_zumama', code: 'zumama', kind: 'Z', type: 'HES-Z', attr: { atk: 150, def: 150 }, layerAllow: { own: 60 }, bonds: ['steadShip'],
    name: N_('森蚺的Z型调整'), desc: N_('获得【坚守】盟约身份\n攻击范围变为自身周围3×3\n攻击范围内有敌人时技力自然回复+1/秒\n二技能或三技能开启时，<$ba.attract>诱导</>攻击范围内的所有敌人至自身位置，直到技能结束\n攻击力每+1，防御力也+1（最多+5000）\n攻击范围内每有一名敌人倒下，自身所有已激活的盟约层数+3（每场战斗最多触发20次，每个盟约最多+60）') },
  { charId: 'char_300_phenxi', code: 'phenxi', kind: 'Z', type: 'ART-Z', attr: { atk: 100, res: 30 },
    name: N_('菲亚梅塔的Z型调整'), desc: N_('所有技能改为弹药类技能（一技能24发，二技能4发，三技能200发；每次攻击或每发炮弹消耗1发弹药，仍需技力开启）\n技能期间攻击速度+100，生命上限+100%（当前生命值按比例保留）\n上下左右相邻的【拉特兰】干员技能结束时，若自身技能仍在持续，则弹药回满\n所有【拉特兰】干员从【拉特兰】盟约效果获得的攻击力翻倍（上限同样翻倍），层数达到500及以上时改为3倍') },
  { charId: 'char_188_helage', code: 'helage', kind: 'Z', type: 'SBL-Z', attr: { atk: 150 }, bonds: ['raidShip'],
    name: N_('赫拉格的Z型调整'), desc: N_('获得【突袭】盟约身份\n每次攻击后生命上限+50并获得1%<$ba.protect>庇护</>（最多80层，撤退或倒下后保留）\n每次部署（包括首次）获得1层【盈月】（最多10层，可累计）：受到治疗+20%，攻击速度+20的<$ba.berserk>坚忍</>效果（与其天赋相同；<$ba.berserk>坚忍</>不叠加，取最高），造成伤害时额外造成攻击力1%的<$ba.dt.erosion>侵蚀损伤</>') },
  { charId: 'char_250_phatom', code: 'phatom', kind: 'Z', type: 'EXE-Z', attr: { atk: 100 }, isoFree: true, layerAllow: { all: 30 }, bonds: ['victoriaShip', 'raidShip', 'indomShip'],
    name: N_('傀影的Z型调整'), desc: N_('获得【维多利亚】、【突袭】与【不屈】盟约身份\n装备能赋予盟约的装备（原本需配合【变形同构体】）时，即使没有【变形同构体】也能获得该盟约身份\n【突袭】总是视为其技能已就绪\n每次部署（含再部署）时，自身所有已激活的盟约层数+3（每场战斗最多触发10次，每个盟约最多+30）') },
  { charId: 'char_479_sleach', code: 'sleach', kind: 'Z', type: 'BEA-Z', attr: { maxHp: 200, res: 30 },
    name: N_('琴柳的Z型调整'), desc: N_('阻挡数始终为0且始终<$ba.invisible>隐匿</>\n自身获得的部署费用翻倍\n在场时所有我方干员的再部署时间流逝速度+50%，技能期间改为+300%') },
  { charId: 'char_479_sleach', code: 'sleach', kind: 'W', type: 'BEA-W', attr: { maxHp: 400 }, bonds: ['deputShip'], layerAllow: { all: Infinity },
    name: N_('琴柳的W型调整'), desc: N_('获得【助力】盟约身份\n释放技能后，若【助力】已激活，所有已激活的盟约层数+2\n在场【助力】干员达到3名及以上时改为+4') },
  { charId: 'char_147_shining', code: 'shining', kind: 'Z', type: 'PHY-Z', attr: { atk: 100, def: 100 }, bonds: ['skillfulShip'],
    name: N_('闪灵的Z型调整'), desc: N_('获得【灵巧】盟约身份\n战斗开始时，我方所有干员都带有【不朽】：持有者第一次受到致命伤害时，其生命值在之后8秒内不会低于1\n治疗友方单位时，使没有【不朽】的目标获得【不朽】（不可叠加），并可以治疗已满血的友方单位（仅为赋予【不朽】）\n赋予冷却结束时，优先治疗没有【不朽】的友方单位\n赋予冷却初始为0秒，每次【不朽】被消耗后+5秒（赋予时不增加）') },
  { charId: 'char_112_siege', code: 'siege', kind: 'Z', type: 'SOL-Z', attr: { maxHp: 300, atk: 100 }, bonds: ['swiftShip'],
    name: N_('推进之王的Z型调整'), desc: N_('获得【迅捷】盟约身份\n在场时我方部署费用上限为999\n自身获得的部署费用翻倍\n每0.5秒消耗超过90点的部署费用，每消耗1点使所有我方干员获得1点技力') },
  { charId: 'char_112_siege', code: 'siege', kind: 'W', type: 'SOL-W', attr: { maxHp: 300, aspd: 30 }, bonds: ['miraShip'], layerAllow: { miraShip: 50 },
    name: N_('推进之王的W型调整'), desc: N_('获得【奇迹】盟约身份\n在场时我方部署费用上限为999\n自身获得的部署费用翻倍\n每0.5秒消耗超过90点的部署费用，每消耗3点使【奇迹】层数+1（每回合最多+50层）') },
  { charId: 'char_112_siege', code: 'siege', kind: 'V', type: 'SOL-V', attr: { maxHp: 300, blockCnt: 2 }, bonds: ['miraShip', 'steadShip'], layerAllow: { victoriaShip: Infinity, miraShip: Infinity },
    name: N_('推进之王的V型调整'), desc: N_('<获得时（精英）或晋升时>获得1名维娜·维多利亚（每场对战限一次）。\n获得【奇迹】与【坚守】盟约身份。\n战斗开始时召唤【友方蒸汽骑士】（同维多利亚B型）。若将召唤2名【友方蒸汽骑士】，改为仅召唤1名，其基础生命/攻击力提升至100000/3000，且【坚守】的3人效果改为将80%伤害转移给【友方蒸汽骑士】。若将召唤3名及以上，每超出1名额外使【友方蒸汽骑士】普攻目标数+2、阻挡数+2、【直到生命尽头】导弹数+8。\n联动效果在双方均上场时生效（任一方倒下也算在场）：\n- 联动：维娜·维多利亚。重铸时同时触发维娜·维多利亚的特质；启用【奋力冲锋】，冲锋结束时释放冲击波（力度6推开敌人，并清除所有我方单位的异常状态）。\n- 联动：焰影苇草。焰影苇草每次攻击命中敌人时施加5秒减速，并使【友方蒸汽骑士】向该敌人发射2枚协助导弹（继承【直到生命尽头】导弹特性）。\n- 联动：号角。号角在重铸时提供的增益翻倍；【友方蒸汽骑士】存活期间号角无法倒下。') },
  { charId: 'char_293_thorns', code: 'thorns', kind: 'Z', type: 'LOR-Z', attr: { maxHp: 250, atk: 100, aspd: 10 },
    name: N_('棘刺的Z型调整'), desc: N_('中毒伤害的触发频率变为3倍\n攻击范围+1\n技能期间攻击范围再+1，攻击目标数+1，并获得<$ba.invisible>隐匿</>\n攻击额外造成攻击力20%的法术伤害和5%的<$ba.dt.neural>神经损伤</>\n每场战斗中第一次技能结束后，立即获得满额技力') },
  { charId: 'char_400_weedy', code: 'weedy', kind: 'Z', type: 'PUS-Z', attr: { maxHp: 250, atk: 100 }, bonds: ['egirShip'],
    name: N_('温蒂的Z型调整'), desc: N_('获得【阿戈尔】盟约身份\n在场时所有敌人重量-2\n目标未处于元素爆发状态时，自身造成的伤害全部转为<$ba.dt.erosion>侵蚀损伤</>\n自身攻击力每提升10%（最多计99层），技力自然回复+0.02/秒，水炮再部署时间-1%') },
  { charId: 'char_400_weedy', code: 'weedy', kind: 'W', type: 'PUS-W', attr: { maxHp: 250, aspd: 30 }, bonds: ['swiftShip'],
    name: N_('温蒂的W型调整'), desc: N_('获得【迅捷】盟约身份\n技能所需技力-30%（与同类效果相加）\n开启技能时，使场上所有敌人获得【湿滑】，并在水炮的再部署冷却超过1秒时将其设为1秒\n【湿滑】最多叠加5层，永久持续：每层重量-1，且每0.5秒若接触红框（敌人出生点），受到1000/2000/4000/8000/16000点真实伤害') },
  { charId: 'char_4098_vvana', code: 'vvana', kind: 'Z', type: 'AFT-Z', attr: { maxHp: 500, atk: 100 },
    name: N_('薇薇安娜的Z型调整'), desc: N_('可施放【微光之触】（冷却12秒，初始冷却0秒）：以任一【卡西米尔】干员攻击范围内的一名敌人为目标（优先首领），7秒后在其所在位置周围菱形2格内爆炸，造成攻击力300%的<$ba.dt.burning>灼燃损伤</>和300%的法术伤害\n若敌人已处于<$ba.dt.burning>灼燃损伤</>爆发状态，法术伤害改为攻击力600%×在场存活的【卡西米尔】干员数\n任一敌人受到<$ba.dt.burning>灼燃损伤</>爆发时，法术抗性永久-2、防御力永久-200（最多10次，薇薇安娜倒下后仍保留）') },
  { charId: 'char_4098_vvana', code: 'vvana', kind: 'W', type: 'AFT-W', attr: { atk: 200 }, bonds: ['steadShip', 'skillfulShip'],
    name: N_('薇薇安娜的W型调整'), desc: N_('获得【坚守】与【灵巧】盟约身份\n伤害类型变为物理\n其他所有【卡西米尔】干员获得与薇薇安娜当前所有攻击速度加成相同的攻击速度\n攻击额外造成相当于攻击力10%的<$ba.dt.erosion>侵蚀损伤</>\n敌人受到<$ba.dt.erosion>侵蚀损伤</>爆发时，永久额外损失150点防御力（可无限叠加），并获得1层【照亮】（至多10层）\n【照亮】：防御力-5%，受到的物理伤害+5%') },
  { charId: 'char_197_poca', code: 'poca', kind: 'W', type: 'SIE-W', attr: { atk: 150 }, bonds: ['deputShip', 'miraShip'], keepAssist: true, layerAllow: { own: 50 },
    name: N_('早露的W型调整'), desc: N_('获得【助力】与【奇迹】盟约身份，并保留协防干员盟约身份\n<$ba.liftoff>起飞</>：技能期间，攻击目标数+2，攻击速度-30，攻击倍率×2（与同类效果相乘），攻击使目标<$ba.root>束缚</>5秒，并优先攻击未被<$ba.root>束缚</>的敌人\n攻击范围内的敌人倒下时，使她所有已激活的盟约层数+5（每场战斗至多触发10次）') },
  { charId: 'char_4098_vvana', code: 'vvana', kind: 'V', type: 'AFT-V', attr: { maxHp: 500, atk: 100 }, bonds: [], keepAssist: true,
    name: N_('薇薇安娜的V型调整'), desc: N_('<获得时（精英）或晋升时> 获得耀骑士临光。（每场对战限一次）\n使玛恩纳获得【坚守】盟约身份，使耀骑士临光获得【迅捷】盟约身份，使锏获得【突袭】盟约身份。只要你拥有精锐薇薇安娜，无论先获得她们还是先获得精锐薇薇安娜都会授予这些盟约；即使之后出售薇薇安娜，已获得的盟约也会保留，但出售后再新获得的对应干员不会再获得。\n可施放【闪耀之触】：冷却50秒，初始冷却0秒。尝试以任一【卡西米尔】干员攻击范围内的一名敌人为目标（优先领袖），在其所在格子吸附的5×5菱形范围（共13格）内预约一次爆炸（标记会跟随目标移动，并在引爆前0.7秒停止移动）。25秒后引爆，造成攻击力1500%的物理伤害。\n仅限首领回合：在【闪耀之触】预约期间，记录你的干员对首领造成的伤害的10%（从预约时开始计算），并显示在首领上方。将记录的伤害追加到爆炸的物理伤害中。\n联动效果仅在对应干员与薇薇安娜均在场时生效（双方倒下时也算在场）：\n- 联动：玛恩纳。玛恩纳的解放者特性始终处于满蓄力状态。所有【卡西米尔】干员攻击速度+30。【闪耀之触】的伤害记录比例提高20%。\n- 联动：耀骑士临光。薇薇安娜与耀骑士临光可以攻击对方攻击范围内的敌人。所有【卡西米尔】干员最大生命+30%。【闪耀之触】的伤害记录比例提高60%。\n- 联动：锏。锏可以再部署至高台位与首领所在格（通常不可部署）。【突袭】等待1秒即尝试再部署干员（原为10秒）。所有【卡西米尔】干员攻击力+30%。【闪耀之触】的伤害记录比例提高40%。') },
  { charId: 'char_4121_zuole', code: 'zuole', kind: 'Z', type: 'SBL-Z', attr: { maxHp: 400, atk: 100 }, bonds: ['swiftShip'],
    name: N_('左乐的Z型调整'), desc: N_('获得【迅捷】盟约身份\n从增益获得的攻击力翻倍\n从自然回复以外的途径获得的技力翻倍\n所有技能可多储存1次\n造成伤害时额外造成攻击力5%的<$ba.dt.burning>灼燃损伤</>和10%的法术伤害') },
].map((m) => Object.freeze({ ...m, id: `${MODZ_PREFIX}${m.kind.toLowerCase()}_${m.code}`, attr: Object.freeze(m.attr), bonds: Object.freeze(m.bonds ?? []) })));

/** @type {Map<string, (typeof MODZ)[number]>} */
const BY_ID = new Map(MODZ.map((m) => [m.id, m]));
const BY_CHAR = new Map();
for (const m of MODZ) BY_CHAR.set(m.charId, [...(BY_CHAR.get(m.charId) ?? []), m]);

/** The Mod Z / W definition of module id `id`, or null. */
export const modZOf = (id) => (typeof id === 'string' ? BY_ID.get(id) ?? null : null);
/** Whether `id` names a Mod Z / W. */
export const isModZ = (id) => !!modZOf(id);
/** The Mod Z / W definitions of operator `charId` (possibly none). */
export const modZFor = (charId) => BY_CHAR.get(charId) ?? [];

const PERMA_SOURCE_BY_CHAR_BOND = Object.freeze({
  char_4064_mlynar: Object.freeze({ steadShip: 'uniequip_fishv_vvana' }),
  char_1014_nearl2: Object.freeze({ swiftShip: 'uniequip_fishv_vvana' }),
  char_1045_svash2: Object.freeze({ arcaneShip: 'uniequip_fishv_typhon', skillfulShip: 'uniequip_fishv_typhon' }),
  char_1046_sbell2: Object.freeze({ preciShip: 'uniequip_fishv_typhon', steadShip: 'uniequip_fishv_typhon' }),
  char_4116_blkkgt: Object.freeze({ raidShip: 'uniequip_fishv_vvana', indomShip: 'uniequip_fishv_typhon' }),
});

/**
 * The Mod Z / W / V definition that granted `bondId` permanently (or via module combo) to `charId`, or null.
 * @param {string|null|undefined} charId @param {string|null|undefined} bondId
 */
export function permaGrantSource(charId, bondId) {
  if (typeof charId !== 'string') return null;
  const byChar = PERMA_SOURCE_BY_CHAR_BOND[charId];
  if (byChar && typeof bondId === 'string' && byChar[bondId]) return BY_ID.get(byChar[bondId]) ?? null;
  return (BY_CHAR.get(charId) ?? []).find((m) => m.grants > 0 || m.id === 'uniequip_fishv_typhon') ?? null;
}

const CACHE = new WeakMap();
/**
 * `form` (a backups form of `charId`) with its Mod Z / W appended to `modules` — only a form that carries modules (the
 * elite forms), at that form's stage. The same object for the same form and language (cached), the form itself when
 * the operator has none.
 * @param {string} charId @param {any} form
 */
export function withModZ(charId, form) {
  const defs = modZFor(charId);
  if (!defs.length || !form) return form;
  const anyForm = defs.some((d) => d.anyForm);   // no official module to ride on (Kal'tsit Esperanta): every form takes it
  const mods = Array.isArray(form.modules) ? form.modules : anyForm ? [] : null;
  if (!mods || (!mods.length && !anyForm)) return form;
  let byLang = CACHE.get(form);
  if (!byLang) CACHE.set(form, byLang = new Map());
  const lang = getLang();
  if (byLang.has(lang)) return byLang.get(lang);
  const level = mods.find((m) => m && Number.isInteger(m.level))?.level ?? 1;
  const base = form.trait ?? { desc: '', descRaw: '', bb: {}, bbStr: {}, rangeGrid: null };
  const records = defs.map((d) => {
    const desc = t(d.desc);
    const plain = desc.replace(/<[@$][^>]*>|<\/>/g, '');
    return Object.freeze({
      uniEquipId: d.id, name: t(d.name), typeName: d.type, typeIcon: d.type.toLowerCase(), icon: d.id, level,
      attr: { ...d.attr },
      traitOverride: { ...base, moduleDesc: plain, moduleDescRaw: desc },
      talentChanges: [],
      fishModZ: d.kind,
    });
  });
  const out = { ...form, modules: [...mods, ...records] };
  byLang.set(lang, out);
  return out;
}

