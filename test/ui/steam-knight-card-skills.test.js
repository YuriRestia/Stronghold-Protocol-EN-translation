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

test('TokenDetail renders all 6 skills for Allied Steam Knight (enemy_1533_stmkgt) only', () => {
  const skTree = TokenDetail({
    token: {
      tokenId: 'enemy_1533_stmkgt',
      name: '最后的蒸汽骑士',
      stats: { maxHp: 65000, atk: 1600, def: 2000, blockCnt: 4 },
    },
  });
  const skText = collectText(skTree).join('\n');
  for (const name of ['蒸汽增压', '猛烈攻势', '直到生命尽头', '战术飞跃', '奋力冲锋', '炮击']) {
    assert.ok(skText.includes(name), `expected ${name} in TokenDetail`);
  }

  const otherTree = TokenDetail({
    token: {
      tokenId: 'token_10028_vigil_wolf',
      name: '狼群',
      stats: { maxHp: 3000, atk: 500, def: 300, blockCnt: 3 },
    },
  });
  const otherText = collectText(otherTree).join('\n');
  assert.ok(!otherText.includes('蒸汽增压'), 'other tokens do not receive Steam Knight skills');
});
