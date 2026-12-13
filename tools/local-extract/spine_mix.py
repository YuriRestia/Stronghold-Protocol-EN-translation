#!/usr/bin/env python3
"""(fork) Official Spine clip crossfades of every model the game draws, read from a locally installed client.

The client blends two clips of a battle model by that model's own SkeletonDataAsset: `defaultMix` (seconds) and the
pair table `fromAnimation[]` / `toAnimation[]` / `duration[]` [src: CN client dump.cs SkeletonDataAsset, fields 0x48-0x60].
The battle SpineAnimator passes no time of its own: PlayAnimation (RVA 0x645F30) sets clips through
SkeletonAnimation.AnimationName / AnimationState.SetAnimation, and AnimationState.NewTrackEntry (RVA 0x642A8A0) takes the
entry's mixDuration from AnimationStateData — the pair's time, else defaultMix [src: CN GameAssembly.dll 2026-11-24,
0x642AA2D-0x642AA4B]. A prefab's CustomMixAnimSetting (SpineAnimator._mixSettings) names an in-between CLIP, not a
time (TryApplyCustomMixAnimSettings RVA 0x647830: SetAnimation(mix clip) then AddAnimation(target)); --report lists
those, the table does not carry them.

An operator's Front and Back skeletons share one name and may differ (char_010_chen: Front has the pair
Skill_3 -> Skill_End_3, Back none), so a face is read from the battle prefab's Front / Back renderer.

Models: every `skel` of data/assets.json and every .skel file of data/local-assets.json. A model's key is its skeleton
file's stem plus `/front` or `/back` when the file sits in a front / back folder (render/spinemix.js mixKey: the same
rule). Bundles: chararts/<operator>.ab and skinpack/<operator>.ab (operators, outfits), the battle token packs
(pkgrps/btl_pfb_tokens_*.ab) with chararts/ and skinpack/<token>.ab (a summon's outfits), the enemy art bundles
(refs/arts/enm_art_*.ab) and the enemy battle prefabs (battle/enm_pfb_*.ab, for --report); a hot update wins
(fx.ab_path). Read only: nothing is written but --out (capped at MAX_OUT_BYTES) and --report.

Usage:
  .venv-extract/Scripts/python tools/local-extract/spine_mix.py [--game <AB root>] [--out data/spine-mix.json]
      [--report <file>] [--only <key>,<key>]
Needs UnityPy + lz4 (tools/local-extract/requirements.txt). Run it after a client update or when the manifest gains
models (new outfits); test/render/spine-mix.test.js checks the table covers the manifest.
"""
import argparse
import json
import re
import struct
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from extract import ROOT, locate_client, prefab_spine_nodes, safe_name  # noqa: E402

MAX_OUT_BYTES = 1 << 20          # the table is ~50 KB; a bigger one is a bug, not data
FACES = {'Front': 'front', 'Back': 'back'}
CHAR_OWNER = re.compile(r'^(char_\d+_[a-z0-9]+)', re.I)
TOKEN_NUM = re.compile(r'^(token_\d+)_', re.I)
PREFAB = re.compile(r'(?:^|/)battle/prefabs/(?:skins/character/|(?:\[uc\])?tokens/|enemies/).+\.prefab$', re.I)
TOKEN_PACKS = 'pkgrps/btl_pfb_tokens_*.ab'
ENEMY_ART = 'refs/arts/enm_art_*.ab'


def mix_key(url):
    """The table key of a skeleton URL: its stem, plus `/front` / `/back` when its folder is one (render/spinemix.js)."""
    parts = re.split(r'[?#]', str(url or ''))[0].split('/')
    stem = re.sub(r'\.skel$', '', parts[-1], flags=re.I)
    face = parts[-2].lower() if len(parts) > 1 and parts[-2].lower() in ('front', 'back') else ''
    return f'{stem}/{face}' if face else stem


def f32(v):
    """The shortest decimal that is the same float32 (the client stores single floats): 0.100000001 -> 0.1."""
    v = float(v)
    want = struct.pack('<f', v)
    for p in range(1, 10):
        s = float('%.*g' % (p, v))
        if struct.pack('<f', s) == want:
            return int(s) if s.is_integer() else s
    return v


def mix_value(sda):
    """A SkeletonDataAsset type tree -> its table value: defaultMix alone, or [defaultMix, [[from, to, s], ...]]."""
    d = f32(sda.get('defaultMix', 0) or 0)
    pairs = [[a, b, f32(t)] for a, b, t in zip(sda.get('fromAnimation') or [], sda.get('toAnimation') or [],
                                               sda.get('duration') or [])]
    return [d, pairs] if pairs else d


def manifest_keys(paths):
    """{key: skeleton URL} of every model the manifests list (data/assets.json `skel`, data/local-assets.json .skel)."""
    out = {}

    def walk(o):
        if isinstance(o, dict):
            for k, v in o.items():
                if isinstance(v, str) and (k == 'skel' or (k == 'path' and v.lower().endswith('.skel'))):
                    out.setdefault(mix_key(v), v)
                else:
                    walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)
    for p in paths:
        if Path(p).is_file():
            walk(json.loads(Path(p).read_text(encoding='utf-8')))
    return out


class Index:
    """What the scanned bundles say: per (skeleton stem, face) the mixes of the battle prefabs' renderers, per stem
    every SkeletonDataAsset's mix, and the prefabs' CustomMixAnimSettings."""

    def __init__(self):
        self.face = {}      # (stem, face) -> {value json: value}
        self.name = {}      # stem -> {value json: value}
        self.custom = {}    # GameObject name -> [[source, target, mix clip], ...]

    @staticmethod
    def _add(table, k, v):
        table.setdefault(k, {})[json.dumps(v)] = v

    def scan(self, env, label, log):
        objects = {o.path_id: o for o in env.objects}
        sdas = {}
        for o in env.objects:
            if o.type.name != 'MonoBehaviour':
                continue
            try:
                t = o.read_typetree()
            except Exception:  # noqa: BLE001 — a script without a readable type tree holds no mix
                continue
            if 'defaultMix' in t and t.get('skeletonJSON'):
                ta = objects.get(t['skeletonJSON'].get('m_PathID')) if not t['skeletonJSON'].get('m_FileID') else None
                if ta is None:
                    continue
                try:
                    stem = safe_name(ta.peek_name() if hasattr(ta, 'peek_name') else ta.read().m_Name).removesuffix('.skel')
                except Exception:  # noqa: BLE001
                    continue
                sdas[o.path_id] = (stem, mix_value(t))
                self._add(self.name, stem, sdas[o.path_id][1])
            ms = t.get('_mixSettings')
            if ms:
                g = t.get('m_GameObject') or {}
                go = objects.get(g.get('m_PathID')) if not g.get('m_FileID') else None
                try:
                    gname = go.read_typetree().get('m_Name') if go is not None else '?'
                except Exception:  # noqa: BLE001
                    gname = '?'
                self.custom.setdefault(f'{label}:{gname}', [[m.get('sourceAnimName'), m.get('targetAnimName'),
                                                               m.get('mixAnimName')] for m in ms])
        for name, ref in env.container.items():
            if not PREFAB.search(name or ''):
                continue
            try:
                root = ref.read_typetree()
                if 'm_Component' not in root:
                    continue
                nodes = prefab_spine_nodes(root, objects)
            except Exception as e:  # noqa: BLE001
                log(f'  warn {name}: {e!r}')
                continue
            for node, _active, pptr in nodes:
                hit = sdas.get(pptr.get('m_PathID'))
                if hit:
                    self._add(self.face, (hit[0], FACES.get(node, '')), hit[1])

    def resolve(self, key):
        """(value, note): the face's prefab renderer first, a faceless model's Front (a directional token) or its only
        renderer next, else every SkeletonDataAsset of that name when they agree; (None, why) otherwise."""
        stem, _, face = key.partition('/')
        tries = [(stem, face)] if face else [(stem, ''), (stem, 'front')]
        for k in tries:
            vals = self.face.get(k)
            if vals and len(vals) == 1:
                return next(iter(vals.values())), None
            if vals:
                return None, f'prefabs disagree: {sorted(vals)}'
        vals = self.name.get(stem)
        if vals and len(vals) == 1:
            return next(iter(vals.values())), None
        if vals:
            return None, f'skeletons of that name disagree and no prefab names the face: {sorted(vals)}'
        return None, 'not found'


def bundles_for(keys, ab_root):
    """The bundle rel paths to scan for `keys` (see the module doc)."""
    import fx
    rels, tags = set(), set()
    for key in keys:
        stem = key.partition('/')[0]
        m = CHAR_OWNER.match(stem)
        if m:
            rels |= {f'chararts/{m.group(1).lower()}.ab', f'skinpack/{m.group(1).lower()}.ab'}
        t = TOKEN_NUM.match(stem)
        if t:
            tags.add(t.group(1).lower())
    if any(k.startswith('token_') for k in keys):
        rels |= set(fx.ab_glob(ab_root, TOKEN_PACKS))
        for tag in tags:   # a summon's outfits sit in its own skinpack (token_10002_kalts_mon3tr_boc_6 -> skinpack/token_10002_kalts_mon3tr.ab)
            rels |= set(fx.ab_glob(ab_root, f'skinpack/{tag}_*.ab')) | set(fx.ab_glob(ab_root, f'chararts/{tag}_*.ab'))
    if any(k.startswith('enemy_') for k in keys):
        rels |= set(fx.ab_glob(ab_root, ENEMY_ART)) | set(fx.ab_glob(ab_root, 'battle/enm_pfb_*.ab'))
    return sorted(rels)


def build(keys, ab_root, log):
    """{models: {key: value}, missing: {key: why}, custom: {...}} for `keys` from the bundles under `ab_root`."""
    import aklz4  # noqa: F401  (registers the LZ4AK decoder)
    import UnityPy
    import fx
    idx = Index()
    rels = bundles_for(keys, ab_root)
    t0 = time.time()
    for i, rel in enumerate(rels):
        f = fx.ab_path(ab_root, rel)
        if not Path(f).is_file():
            continue
        try:
            env = UnityPy.load(str(f))
        except Exception as e:  # noqa: BLE001 — corrupt or unsupported bundle: report and continue
            log(f'FAIL load {rel}: {e!r}')
            continue
        idx.scan(env, rel, log)
        if i % 50 == 0:
            log(f'{i + 1}/{len(rels)} bundles, {time.time() - t0:.0f} s')
    models, missing = {}, {}
    for key in sorted(keys):
        v, why = idx.resolve(key)
        if why:
            missing[key] = why
        else:
            models[key] = v
    return {'models': models, 'missing': missing, 'custom': idx.custom, 'bundles': len(rels)}


ABOUT = ('Official Spine crossfades per model: SkeletonDataAsset defaultMix (s), or [defaultMix, [[from, to, s], ...]] '
         'with its pair mixes. Key: the skeleton file stem, plus /front or /back. Generated by '
         'tools/local-extract/spine_mix.py from the CN client; do not edit by hand.')


def render_table(models, missing):
    """data/spine-mix.json text: one model per line (readable diffs after a client update)."""
    dump = lambda v: json.dumps(v, ensure_ascii=False, separators=(',', ':'))  # noqa: E731
    rows = [f'  {dump(k)}:{dump(models[k])}' for k in sorted(models)]
    return ('{\n' + f'"_about":{dump(ABOUT)},\n"models":{{\n' + ',\n'.join(rows) + '\n},\n'
            + f'"missing":{dump(sorted(missing))}\n}}\n')


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    ap.add_argument('--game', help='AB root of the client (default: the located install)')
    ap.add_argument('--out', default=str(ROOT / 'data/spine-mix.json'))
    ap.add_argument('--report', help='also write the missing models and the CustomMixAnimSettings here (JSON)')
    ap.add_argument('--only', help='comma-separated keys (a quick check; --out is not written)')
    a = ap.parse_args()
    ab_root = locate_client(a.game)
    if not ab_root:
        sys.exit('no client found (--game <AB root>)')
    keys = manifest_keys([ROOT / 'data/assets.json', ROOT / 'data/local-assets.json'])
    if a.only:
        keys = {k: v for k, v in keys.items() if k in set(a.only.split(','))}
    r = build(keys, ab_root, lambda s: print(s, file=sys.stderr))
    print(f'{len(r["models"])} models, {len(r["missing"])} missing, {r["bundles"]} bundles', file=sys.stderr)
    if a.report:
        Path(a.report).write_text(json.dumps({'missing': r['missing'], 'custom': r['custom']}, ensure_ascii=False,
                                             indent=1)[:MAX_OUT_BYTES * 4], encoding='utf-8')
    if a.only:
        print(json.dumps(r['models'], ensure_ascii=False, indent=1))
        return
    text = render_table(r['models'], r['missing'])
    if len(text.encode('utf-8')) > MAX_OUT_BYTES:
        sys.exit(f'refusing to write {len(text)} bytes (cap {MAX_OUT_BYTES})')
    Path(a.out).write_text(text, encoding='utf-8', newline='\n')
    print(f'wrote {a.out}', file=sys.stderr)


if __name__ == '__main__':
    main()
