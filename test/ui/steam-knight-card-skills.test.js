import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TokenDetail } from '../../public/js/ui/detailPanel.js';

function collectText(vnode, out = []) {
  if (vnode == null || typeof vnode === 'boolean') return out;
  if (typeof vnode === 'string' || typeof vnode === 'number') {
    out.push(String(vnode));
    return out;
  }
  if (Array.isArray(vnode)) {
    for (const c of vnode) collectText(c, out);
    return out;
  }
  if (typeof vnode === 'object') {
    if (vnode.props?.title) out.push(String(vnode.props.title));
    collectText(vnode.props?.children, out);
  }
  return out;
}

function collectClasses(vnode, out = []) {
  if (vnode == null || typeof vnode !== 'object') return out;
  if (Array.isArray(vnode)) {
    for (const c of vnode) collectClasses(c, out);
    return out;
  }
  if (typeof vnode.props?.class === 'string') out.push(vnode.props.class);
  collectClasses(vnode.props?.children, out);
  return out;
}

test('TokenDetail renders all 6 skills in operator .dskill format and Reforge block for Allied Steam Knight only', () => {
  const skTree = TokenDetail({
    token: {
      tokenId: 'enemy_1533_stmkgt',
      name: '最后的蒸汽骑士',
      stats: { maxHp: 65000, atk: 1600, def: 2000, blockCnt: 4 },
    },
    live: {
      src: 'battle',
      skReforge: {
        left: 2,
        atk: 1200,
        aspd: 45,
        hp: 15000,
        block: 2,
        sanctuaryPct: 10,
        shiftForce: 2,
        burnPct: 15,
        fearDur: 10,
      },
    },
  });
  const skText = collectText(skTree).join('\n');
  const classes = collectClasses(skTree).join(' ');
  assert.ok(classes.includes('dskill'), 'uses operator .dskill layout');
  assert.ok(classes.includes('dskill__tags'), 'includes operator .dskill__tags');
  assert.ok(classes.includes('dsec--reforge'), 'renders Reforge section when live.skReforge is present');
  for (const name of ['蒸汽增压', '猛烈攻势', '直到生命尽头', '战术飞跃', '奋力冲锋', '炮击', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6']) {
    assert.ok(skText.includes(name), `expected ${name} in TokenDetail`);
  }
  assert.ok(skText.includes('2') && skText.includes('1200') && skText.includes('15%'), 'renders Reforge numbers');

  const otherTree = TokenDetail({
    token: {
      tokenId: 'token_10028_vigil_wolf',
      name: '狼群',
      stats: { maxHp: 3000, atk: 500, def: 300, blockCnt: 3 },
    },
  });
  const otherText = collectText(otherTree).join('\n');
  assert.ok(!otherText.includes('蒸汽增压'), 'other tokens do not receive Steam Knight skills');
  assert.ok(!otherText.includes('REFORGE'), 'other tokens do not receive Reforge section');
});
