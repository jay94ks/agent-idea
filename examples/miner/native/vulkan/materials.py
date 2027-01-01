"""Check the two real Vulkan readbacks; no image generation or dependencies."""
from math import pi, sqrt
from pathlib import Path

ROWS = ['***##', '#3#1#', '####F', '#####']
HEADER = b'P6\n240 192\n255\n'


def require(ok, message):
    if not ok:
        raise ValueError(message)


def flat_rgb(raised, stylized):
    # Independent scalar M1 reference for N=V=up, fully warm band, zero rim.
    palette, m, r = ((65, 110, 178), .05, .62) if raised else ((26, 43, 71), .03, .78)
    x = .82 / sqrt(.45**2 + .35**2 + .82**2)
    h2 = (1 + x) / 2
    a2 = r**4
    distribution = a2 / (pi * (1 + (a2 - 1)*h2)**2)
    visibility = .5 / (x + sqrt(x*x*(1-a2) + a2))
    result = []
    for byte, cool, warm in zip(palette, (.56, .51, .92), (1.10, .96, .80)):
        base = ((byte/255 + .055)/1.055)**2.4
        f0 = .04*(1-m) + base*m
        f = f0 + (1-f0)*(1-sqrt(h2))**5
        d = (1-f)*(1-m)*base/pi
        s = distribution*visibility*f
        c = 3.2*x*(d+s)
        if stylized:
            c = .06*base*cool + 3.2*(d*warm*(.28*x+.72*.86) + .65*x*s/(1+s))
        c /= 1+c
        result.append(round(255*(12.92*c if c <= .0031308 else 1.055*c**(1/2.4)-.055)))
    return tuple(result)


def inspect(raw, mode):
    require(raw.startswith(HEADER) and len(raw) == len(HEADER)+240*192*3, mode+' invalid P6 extent or size')
    pixels = raw[len(HEADER):]
    faces = []
    for i, token in enumerate(''.join(ROWS)):
        def sample(x, y, expected=None):
            j = 3*((48*(i//5)+y)*240 + 48*(i%5)+x)
            rgb = tuple(pixels[j:j+3])
            if expected is not None:
                require(max(abs(a-b) for a, b in zip(rgb, expected)) <= 1,
                        f'{mode} cell {i}:{token} ({x},{y}) {rgb} expected {expected}')
            return rgb

        raised = token in '#F'
        face = flat_rgb(raised, mode == 'stylized')
        sample(0, 0, (8, 13, 32))
        left, right = sample(3, 24), sample(44, 24)
        require((sum(left) > sum(right)) if raised else (sum(right) > sum(left)),
                f'{mode} cell {i} bevel lighting')
        # Symbol-free strip across every tile, including the exposed mines.
        faces.extend(sample(x, y, face) for y in (6, 7, 40, 41) for x in range(6, 42))
        if token == '*':
            sample(24, 24, (255, 65, 95))
            sample(20, 19, (255, 224, 192))
        elif token == 'F':
            sample(22, 17, (255, 181, 45))
            sample(15, 32, (255, 251, 222))
        elif token in '13':
            shape = '010110010010111' if token == '1' else '111001111001111'
            ink = (95, 235, 255) if token == '1' else (255, 233, 145)
            for n, bit in enumerate(shape):
                sample(18+n%3*6, 12+n//3*6, ink if bit == '1' else face)
        else:
            sample(24, 24, face)
    return faces


def compare(a, b):
    require(a != b, 'identical readbacks')
    pbr = inspect(a, 'pbr')
    stylized = inspect(b, 'stylized')
    changed = sum(x != y for x, y in zip(pbr, stylized))
    require(changed > 0, 'no material pixels changed')
    return changed, len(pbr)


if __name__ == '__main__':
    require(Path('after.board').read_text().splitlines() == ['STAR1 5 4'] + ROWS, 'wrong board')
    a, b = (Path(mode+'.ppm').read_bytes() for mode in ('pbr', 'stylized'))
    changed, total = compare(a, b)
    for label, first, second in [
            ('swapped modes', b, a), ('identical', a, a),
            ('blank', a, HEADER + bytes(240*192*3)),
            ('truncated', a, b[:-1]),
            ('dimensions', a, b.replace(b'240 192', b'192 240', 1))]:
        try:
            compare(first, second)
        except ValueError as error:
            print('rejected', label, error)
        else:
            raise RuntimeError('accepted '+label)
    print(f'materials PASS 240x192 changed material samples={changed}/{total}')