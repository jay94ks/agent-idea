from pathlib import Path

HEADER = b'P6\n240 192\n255\n'
BEFORE = '#####' '#3###' '####F' '#####'
AFTER = '***##' '#3#1#' '####F' '#####'


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def inspect(raw, cells, report):
    require(raw.startswith(HEADER), 'wrong dimensions/header')
    data = raw[len(HEADER):]
    require(len(data) == 240*192*3, 'invalid byte count')
    tiles = []
    seen = set()
    for i, token in enumerate(cells):
        base = (i//5*240 + i%5)*48*3
        tile = b''.join(data[k:k+144] for k in range(base, base+48*720, 720))
        tiles.append(tile)

        def sample(x, y, expected):
            j = 3*(48*y+x)
            rgb = tuple(tile[j:j+3])
            require(max(abs(a-b) for a, b in zip(rgb, expected)) <= 1,
                    f'cell {i} {token} ({x},{y}) {rgb} expected {expected}')
            if report and token not in seen:
                print(f'{i}:{token} ({x},{y})={rgb}')

        raised = token in '#F'
        sample(0, 0, (8, 13, 32))
        sample(10, 10, (72, 117, 185) if raised else (26, 43, 71))
        sample(24, 3, (156, 225, 255) if raised else (10, 16, 38))
        sample(24, 44, (27, 42, 101) if raised else (68, 98, 134))
        if token == 'F':
            sample(22, 17, (255, 181, 45))
            sample(15, 32, (255, 251, 222))
        elif token == '*':
            sample(24, 24, (255, 65, 95))
            sample(20, 19, (255, 224, 192))
        elif token in '13':
            shape = '010110010010111' if token == '1' else '111001111001111'
            ink = (95, 235, 255) if token == '1' else (255, 233, 145)
            for n, bit in enumerate(shape):
                sample(18+n%3*6, 12+n//3*6, ink if bit == '1' else (26, 43, 71))
        else:
            sample(24, 24, (65, 110, 178))
        seen.add(token)
    return tiles


def compare(a, b, report=False):
    left = inspect(a, BEFORE, report)
    right = inspect(b, AFTER, report)
    changed = [i for i in range(20) if left[i] != right[i]]
    require(changed == [0, 1, 2, 8], f'unexpected changes: {changed}')
    if report:
        print('240x192 changed:', changed)


def load(name, expected):
    lines = Path(name+'.board').read_text().splitlines()
    require(lines == ['STAR1 5 4'] + [expected[i:i+5] for i in range(0,20,5)], name+' state')
    return Path(name+'.ppm').read_bytes()


a = load('before', BEFORE)
b = load('after', AFTER)
compare(a, b, True)
for label, bad in [('blank', HEADER + bytes(240*192*3)), ('stale', a),
                   ('dimensions', b.replace(b'240 192', b'192 240', 1)),
                   ('unexpected change', b[:-1] + bytes([b[-1] ^ 255]))]:
    try:
        compare(a, bad)
    except ValueError as error:
        print('rejected', label, error)
    else:
        raise RuntimeError('accepted '+label)
print('pixel checks PASS')