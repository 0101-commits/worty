"""프라임 독한/한독 해독본(primedict.sqlite) → Worty 사전 표 5개 모양의 정제본(dict_refined.sqlite).

사전 글은 공개 저장소에 두지 않는다. 이 스크립트(코드)만 저장소에 있고, 읽고 쓰는 파일은 둘 다 PC 의 저장소 밖 폴더다.
usage: python -I scripts/dict/refine.py <primedict.sqlite> <dict_refined.sqlite>

정제:
- 표제어: 분철점·강세 표시는 head 에만 두고 lemma 는 맨 꼴(NFC). fold = 소문자 + 움라우트 풀기(찾기용)
- 뜻: 앞머리(묶음 번호, 품사 표기, 완료 조동사, 변화 꼴, 번호)를 걷고 전문어·말투 꼬리표는 domain, 쓰임 안내는 note, 참조는 see 로
- 줄임 풀기: e-n → einen, s-m → seinem, k-e → keine …, jm. → jemandem, jn. → jemanden, js. → jemandes, et. → etwas, et.⁴ → etwas(4격)
- 예문: 한국어 풀이가 괄호로 시작하면 독일어 쪽에 붙던 것을 다시 나눔
- 사전 기호는 유니코드 이스케이프로만 쓴다(저장소 유출 검사 tests/dict-leak.test.mjs 가 이 글자들을 찾는다)
- 다른 꼴(dict_form): 옛 철자·다른 표제어, 사전 변이형, 명사 복수, 동사 과거·과거분사
"""
import json
import os
import re
import sqlite3
import sys
import unicodedata

SRC, OUT = sys.argv[1], sys.argv[2]
CAND = os.path.join(os.path.dirname(SRC), 'worty_de_candidates.json')

HANGUL = re.compile(r'[가-힣]')
LATIN = re.compile(r'[A-Za-zÄÖÜäöüß]')
ROMAN = 'ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ'
SUP_CASE = {'²': '2격', '³': '3격', '⁴': '4격'}
STEM = {'e': 'ein', 's': 'sein', 'k': 'kein', 'm': 'mein', 'd': 'dein'}
END = {'e': 'e', 'n': 'en', 'm': 'em', 'r': 'er', 's': 'es'}
POS_RX = [
    (r'^(m|f|n)\.$', 'noun'), (r'^pl\.$', 'noun'), (r'^(t|i|refl|imp|v)\.$', 'verb'), (r'^(a|p\.a)\.$', 'adj'),
    (r'^adv\.$', 'adv'), (r'^prp\.$', 'prep'), (r'^(cj|konj|conj|kj)\.$', 'conj'), (r'^prn\.$', 'pron'),
    (r'^int\.$', 'other'), (r'^(num|art|pref|suf)\.$', 'other'),
]
# 뜻 칸 앞머리에 붙어 오는 품사 표기
LABEL = r'(?:(?:u|od)\.\s*)?(?:m|f|n|t|i|refl|imp|v|a|p\.a|p\.p|adv|prp|prn|cj|konj|int|num|art|pl|pref|suf)\.'


def nfc(s):
    return unicodedata.normalize('NFC', s) if s else s


def plain(s):
    """분철점·강세 표시를 뺀 맨 꼴(움라우트는 둠)."""
    s = unicodedata.normalize('NFD', s or '')
    s = s.replace('̱', '').replace('̣', '')
    s = unicodedata.normalize('NFC', s)
    return s.replace('·', '').replace('‖', '').replace('|', '').strip()


def fold(s):
    """찾기 열쇠: 소문자, 결합 부호와 움라우트 풀기, ß → ss."""
    s = unicodedata.normalize('NFD', plain(s).lower())
    s = ''.join(ch for ch in s if not unicodedata.combining(ch))
    return s.replace('ß', 'ss').strip()


def tag(s, t):
    m = re.search(r'<' + t + r'>(.*?)</' + t + '>', s or '', re.S)
    return m.group(1) if m else None


SUPD = str.maketrans('0123456789', '⁰¹²³⁴⁵⁶⁷⁸⁹')


def strip_tags(s):
    s = re.sub(r'<exa>[^<]*</exa>', '', s or '')
    s = re.sub(r'<(?:sup|SUP)>(.*?)</(?:sup|SUP)>', lambda m: m.group(1).translate(SUPD), s)
    s = re.sub(r'<ExpNo>(.*?)</ExpNo>', r'\1 ', s)
    s = re.sub(r'<ExpNoSub>(.*?)</ExpNoSub>', r' \1) ', s)
    s = re.sub(r'<[^>]+>', ' ', s)
    s = s.replace('&amp;', '&').replace('&lt;', '<').replace('&gt;', '>')
    return re.sub(r'[ \t]+', ' ', s).strip()


def expand(t):
    """사전 줄임말을 풀어 쓴다(독일어 쪽). 한국어 글에는 이 꼴이 없어 글 전체에 돌려도 된다."""
    if not t:
        return t

    def art(m):
        a, b = m.group(1), m.group(2)
        w = STEM[a.lower()] + END[b]
        return w.capitalize() if a.isupper() else w
    t = re.sub(r'(?<![\w-])([eskmdESKMD])-([enmrs])(?![\w-])', art, t)

    def case(m):
        w = {'jm': 'jemandem', 'jn': 'jemanden', 'js': 'jemandes', 'et': 'etwas'}[m.group(1)]
        sup = m.group(2)
        return w + (f'({SUP_CASE[sup]})' if sup else '')
    t = re.sub(r'(?<![\w.])(jm|jn|js|et)\.([²³⁴])?', case, t)
    # 풀어 쓴 낱말 바로 뒤에 다음 낱말이 붙어 있던 것 띄우기
    t = re.sub(r'\b(jemandem|jemanden|jemandes|etwas)(\(\d격\))?(?=[A-Za-zÄÖÜäöü(\[])', lambda m: m.group(0) + ' ', t)
    t = re.sub(r'(?<=\s)od\.(?=\s)', 'oder', t)
    return re.sub(r'[ \t]{2,}', ' ', t)


def split_ex(t, first='de'):
    """예문 한 줄 → (꼬리표, 앞 말, 뒷 말). 앞 말이 독일어면 한국어가 처음 나오는 곳에서 자른다.
    괄호 안에 한국어가 든 괄호로 시작하는 풀이((누구에게) 무엇을 …)는 괄호 앞에서 자른다."""
    label = ''
    m = re.match(r'\s*([\u2985\u2e28][^\u2986\u2e29]*[\u2986\u2e29])\s*', t)
    if m:
        label, t = m.group(1), t[m.end():]
    rx = HANGUL if first == 'de' else LATIN
    depth, cut = 0, None
    pairs = {'(': ')', '[': ']'}
    for i, ch in enumerate(t):
        if depth == 0 and ch in pairs and first == 'de':
            j = t.find(pairs[ch], i)
            if j > i and HANGUL.search(t[i:j]) and not LATIN.search(t[i:j]):
                cut = i
                break
        if ch in '([\u3018\u2e28\u2985《':
            depth += 1
        elif ch in ')]\u3019\u2e29\u2986》':
            depth = max(0, depth - 1)
        elif depth == 0 and rx.match(ch):
            cut = i
            break
    if cut is None:
        return label, t.strip(), ''
    return label, t[:cut].strip(), t[cut:].strip()


def worty_pos(label):
    out = []
    for lab in (label or '').split():
        for rx, p in POS_RX:
            if re.match(rx, lab.strip(';,')) and p not in out:
                out.append(p)
    return out


DECL = r'(?:-[\wäöüß()\'’.]*|\.\.[\wäöüß()]+|‒|[A-ZÄÖÜ][\wäöüß]*(?=\s*[,;]))\s*[,;]?\s*'


def clean_decl(d):
    """변화 줄: 품사 표기, 발음 괄호, 강세 표시를 뺀다(-es, Häuser)."""
    if not d:
        return None
    d = re.sub(r'^(?:' + LABEL + r'\s*;?\s*)+', '', d.strip())
    d = re.sub(r'\[[^\]]*[ˈːɐəʏɔɛεŋʃ͜][^\]]*\]', '', d)
    d = unicodedata.normalize('NFC', unicodedata.normalize('NFD', d).replace('̱', '').replace('̣', ''))
    return expand(re.sub(r'\s+', ' ', d).strip(' ,;')) or None


def clean_gloss(text, sense_no):
    """뜻 한 칸 → (gloss, domain, note, see, decl). decl = 앞머리에서 걷은 변화 꼴(f. -en, …)."""
    t = (text or '').strip()
    decl = None
    t = re.sub('^[' + ROMAN + r']\s*', '', t)
    for _ in range(6):  # 품사 표기 · 완료 조동사 · 변화 꼴이 섞여 여러 번 온다
        n = t
        t = re.sub(r'^' + LABEL + r'\s*;?\s*', '', t)
        t = re.sub(r'^\(\s*[hs]\.(?:\s*[,u.]*\s*[hs]\.)?\s*\)\s*', '', t)
        m = re.match(r'^(?:od\.\s*)?(?:' + DECL + r')+', t) if re.match(r'^(?:od\.\s*)?(?:-|\.\.|‒)', t) else None
        if m:
            decl = decl or m.group(0)
            t = t[m.end():]
        if t == n:
            break
    if sense_no and t.startswith(sense_no + ' '):
        t = t[len(sense_no) + 1:]
    elif sense_no and t == sense_no:
        t = ''
    domain, note = [], []
    while True:
        m = re.match(r'\s*\u3018([^\u3019]+)\u3019\s*|\s*\u2985([^\u2986]+)\u2986\s*|\s*\u2e28([^\u2e29]+)\u2e29\s*', t)
        if not m:
            break
        if m.group(1) or m.group(2):
            domain.append((m.group(1) or m.group(2)).strip())
        else:
            note.append(expand(m.group(3).strip()))
        t = t[m.end():]
    see = None
    m = re.match(r'\s*\u21c0\s*(.+)$', t)
    if m:
        see, t = m.group(1).strip(), ''
    return expand(t.strip()), ','.join(domain) or None, '; '.join(note) or None, see, decl


def main():
    src = sqlite3.connect(SRC)
    cand = {c['prime_serno']: c for c in json.load(open(CAND, encoding='utf-8'))}
    if os.path.exists(OUT):
        os.remove(OUT)
    out = sqlite3.connect(OUT)
    out.executescript(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'migrations', '0019_dict.sql'), encoding='utf-8').read())

    # ---- 뜻: 표제어별 차례(seq = 해독본 de_example.sense_idx 와 같은 차례)
    senses = {}
    for serno, grp, label, gram, no, text in src.execute(
            'select serno, grp, pos_label, gram, sense_no, text from de_sense order by rowid'):
        senses.setdefault(serno, []).append((grp, label, gram, no, text))

    ent_rows, sense_rows, ex_rows, form_rows = [], [], [], set()
    by_search = {}
    for (serno, search, head, lemma, homonym, alts, star, is_sub, father, ipa, strong, xml) in src.execute(
            'select serno, search, headword, lemma, homonym, alt_forms, star, is_sub, father_serno, ipa, strong_verb, xml '
            'from de_entry order by serno'):
        lemma = nfc(lemma)
        c = cand.get(serno, {})
        hx = tag(xml, 'hx') or xml or ''
        groups = re.findall(r'<EntryGroup>(.*?)</EntryGroup>', hx, re.S) or [hx]
        decl = None
        for g in groups:
            et = tag(g, 'EntryText')
            if et and strip_tags(et):
                decl = strip_tags(et)
                break
        # 뜻 묶음 머리(PartGroup 의 PartText): 묶음 번호 + 품사 + 쓰임 틀
        bx = tag(xml, 'bx') or ''
        frames = []
        for pg in re.findall(r'<PartGroup>(.*?)</PartGroup>', bx, re.S):
            pt = strip_tags(tag(pg, 'PartText') or '')
            m = re.search(r'\u2e28([^\u2e29]+)\u2e29', pt)
            frames.append(expand(m.group(1).strip()) if m else None)
            if decl is None:  # 명사 변화 줄이 묶음 머리에 오는 표제어도 있다
                rest = re.sub('^[' + ROMAN + r']\s*', '', pt.split('\u2e28')[0]).strip()
                rest = re.sub(r'^(?:' + LABEL + r'\s*;?\s*)+', '', rest).strip(' ,;')
                if re.match(r'^(?:-|\.\.|‒)', rest):
                    decl = rest
        pos_all, aux = [], []
        for seq, (grp, label, gram, no, text) in enumerate(senses.get(serno, [])):
            for p in worty_pos(label):
                if p not in pos_all:
                    pos_all.append(p)
            for a in re.findall(r'[hs]', gram or ''):
                if a not in aux:
                    aux.append(a)
            gloss, domain, note, see, d2 = clean_gloss(text, no)
            if seq == 0 and decl is None and d2:
                decl = d2
            frame = frames[grp] if grp is not None and grp < len(frames) else None
            sense_rows.append((serno, seq, grp or 0, label, no, frame, domain, note, gloss, see))
        if c.get('pos') and c['pos'] not in pos_all:
            pos_all.insert(0, c['pos'])
        ipa_ok = c.get('ipa') if c.get('ipa') and not HANGUL.search(c['ipa']) else None
        ent_rows.append((serno, lemma, fold(lemma), nfc(head) or lemma, homonym, pos_all[0] if pos_all else None,
                         ','.join(pos_all) or None, c.get('gender'), nfc(c.get('plural')), clean_decl(nfc(decl)), ipa_ok,
                         star or 0, father if is_sub else None, 1 if strong else 0, ','.join(aux) or None))
        keys = {fold(k) for k in (search or lemma).split(',') if k.strip()}  # search = 찾기 꼴 여럿(쉼표)
        for k in keys:
            by_search.setdefault(k, []).append(serno)
            if k != fold(lemma):
                form_rows.add((k, serno, 'alt'))
        # 다른 꼴
        for a in (alts or '').split('|'):
            if a and fold(a) != fold(lemma):
                form_rows.add((fold(a), serno, 'alt'))
        pl = c.get('plural')
        if pl and fold(pl) != fold(lemma):
            form_rows.add((fold(pl), serno, 'pl'))
        if 'verb' in pos_all and decl:
            m = re.match(r'\s*\(([^)]*)\)', decl)
            if m:
                for f in re.split(r'[,;]\s*', m.group(1)):
                    f = plain(re.sub(r'\[.*?\]|\(.*?\)', '', f)).strip()
                    if f and re.fullmatch(r'[A-Za-zÄÖÜäöüß ]+', f) and len(f) > 1:
                        form_rows.add((fold(f), serno, 'vf'))

    # 사전 변이형(소문자 접힌 꼴 → 대표 꼴)
    for form, base in src.execute("select form, base from variant where dict='dk'"):
        for serno in by_search.get(fold(base), []):
            if fold(form) != fold(base):
                form_rows.add((fold(form), serno, 'var'))

    # ---- 예문
    seqs = {}
    for serno, sidx, raw in src.execute('select serno, sense_idx, raw from de_example order by rowid'):
        label, de, ko = split_ex(raw or '', 'de')
        de, ko = expand(nfc(de)).strip(), (ko or '').strip()
        if not de:
            continue
        n = seqs.get(serno, 0)
        seqs[serno] = n + 1
        sentence = 1 if re.match(r'^[A-ZÄÖÜ„"]', de) and re.search(r'[.!?]["“]?$', de) else 0
        ex_rows.append((serno, n, sidx, label or None, de, ko, sentence))

    # ---- 한독: 머리 줄 빼고 본문, 독일어 쪽 줄임 풀기
    ko_rows = []
    for serno, head, hanja, kind, text in src.execute('select serno, headword, hanja, kind, text from ko_entry order by serno'):
        lines = (text or '').split('\n')
        body = '\n'.join(expand(l) for l in lines[1:]).strip()
        ko_rows.append((serno, nfc(head), hanja, kind, body))

    out.executemany('insert into dict_entry values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', ent_rows)
    out.executemany('insert into dict_sense values (?,?,?,?,?,?,?,?,?,?)', sense_rows)
    out.executemany('insert into dict_example values (?,?,?,?,?,?,?)', ex_rows)
    out.executemany('insert into dict_ko values (?,?,?,?,?)', ko_rows)
    out.executemany('insert into dict_form values (?,?,?)', sorted(form_rows))
    out.commit()
    for t in ('dict_entry', 'dict_sense', 'dict_example', 'dict_ko', 'dict_form'):
        n = out.execute(f'select count(*) from {t}').fetchone()[0]
        print(t, n)
    out.execute('vacuum')
    out.close()
    print('bytes', os.path.getsize(OUT))


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    main()
