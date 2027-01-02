# 지평선 너머 — Godot / Vulkan

루나는 피규어 같은 체형의 신비한 **가상 단백질 기반 생물체**다. 인간과 어느 정도 닮았을지도 모르지만, 내부 구조와 파단 특성은 알 수 없다. 이 시각화는 사람을 다룬 원 연구와 별개의 가상 실험이다. 길이·재료 상수·파단 한계는 설명용 가정이며 단백질이나 겉모습에서 얻은 실측값이 아니다.

`godot/project.godot`를 Windows Godot 4.8에서 열고 가져오기가 끝나면 F5. 렌더러는 Forward+, Windows 드라이버는 Vulkan으로 지정했다. 플러그인·네트워크 불필요. 초기 화면은 정지된 외부 수신 시점이며 오른쪽의 낙하자는 배정된 `assets/luna.glb`다. 원본 스킨·텍스처를 사용하며 가져오기 실패 시 붉은 한국어 메시지를 표시한다. 대체 캐릭터는 없다.

## 조작 및 확인 순서

- `휠 ↑ / 1` 외부, `휠 ↓ / 2` 낙하자. 숫자 입력 중에는 입력 칸이 우선한다. `Space` 또는 버튼으로 재생·정지. 슬라이더 또는 `1.01 → 1.00 → 0.99 → 0.20 → 0.05` 표본 버튼으로 이동하며, 역순으로도 확인할 수 있다. 버튼 점프는 정지한다. 시작보다 큰 표본은 시작점으로 제한한다.
- `루나 상세 열기`는 양쪽에서 사용 가능하다. 원본의 얼굴·발끝은 +X, 손은 ±Z로 향한다. 공통 모델 좌표에서 정면 카메라는 +X, 측면은 +Z다. 외부 주 화면에서는 공통 모델을 Y축으로 −90° 회전해 얼굴을 관찰자 쪽으로 향하게 한다. 크게/여유 버튼으로 전체 형체를 비교한다. **낙하자 국소 모형 (수신 영상 아님)** 과 **지연 수신 · 외부 방출**은 서로 다른 사건이다. 감광 한계 아래의 외부 수신 영상은 비우고, 내부 영상으로 대체하지 않는다. 낙하자 주 화면에서는 안쪽에서도 하늘을 계속 그린다.
- 질량 및 시작 반경 변경은 새 초기 상태에서 정지한다. 배속은 표시용 진행률만 바꾼다. 같은 질량·시작점·반경이면 같은 위치/속도/형체다. 표시상의 46% 지평선 배치는 물리적 시간 비율이 아니다. 800×500 및 1152×720 창 모두에서 확인할 것.

## 재현 표본 및 수치 기준

| 입력 | 조작 | 확인할 결과 |
|---|---|---|
| 10 태양질량, `x₀=2.000` (기본) | 외부 정면 상세에서 시작 → 낙하자 상세의 x=1 → 0.20 → 0.05 → 역순 | 시작점은 무변형. x=1에서 연결, 0.20에서는 젤 외형으로 전환 중, 0.05에서는 떨어진 젤 잔해 두 개가 예상된다. 분리 x≈0.730975(진행률 약 66.5%), 종료 D≈5.05975 m, 실제 틈 ≈5.9 μm. 상세 그림의 틈만 과장하며 물리값은 라벨에 별도로 표시한다. |
| 10 태양질량, `x₀=1.001` | x=1부터 0.20/0.05까지 이동 | 시작 부근에서 즉시 분리되지 않음. 강성 무시 근사에서 분리 x≈0.365. |
| 10 태양질량, `x₀=4`, `100` | 정지 상태에서 슬라이더를 분리 반경 양쪽으로 이동하고 외부·낙하자 상세 왕복 | 독립 RK4 비교값은 각각 x≈1.462, 20.724 (기본 x₀=2는 0.731). 외부에는 해당 방출이 수신 스케줄에 들어오고 밝기가 남은 경우에만 나타난다. |
| 400만 태양질량, `x₀=1.001`, `2`, `100` | 위와 같은 점프 순서 후 역순 | x=0.05까지 연결 유지 예상. 종료 k≈5.16 s⁻², 정적 신장 추정 k/(6400−k)≈0.00081 (동적 결과와 구분). |

Schwarzschild 반경 \(R_s=2GM/c^2\), \(x=r/R_s\). 무한원 정지 에너지의 방사 낙하이며, 시뮬레이션 개시점은 궤도상의 `x₀`다(낙하 자체가 정지했다는 뜻이 아니다). 개시 이후 고유시간은 \(2R_s(x_0^{3/2}-x^{3/2})/(3c)\). 지평선부터 r=0까지 형식값은 약 65.7 μs/26.3 s, 2 m 방사 조석 가속도차는 약 2.06×10⁸/0.00129 m/s² (10/400만 태양질량). 실제 표시는 x=0.05에서 종료한다.

## 변형과 기능 상실: 어디까지 추정할 수 있나

1. **표본 확인.** 상세창의 `x=r/rₛ`와 `Δτ`는 표시 중인 모형 표본의 반경과 시작 이후 고유시간이다. 외부의 `Δτ`는 수신 시계가 아니라 방출 사건에서의 모형값이다. 방사·횡 X/Z 각각의 부호 있는 퍼센트는 정지 길이(100%) 대비 변화량이다. 중심 간격과 물리 틈은 별도 길이이며 카메라 배율·젤 외형은 기능 지표가 아니다. `시작 → …`은 이미 도달한 사건만 늦은 반경 순으로 표시한다.
2. **변형 → 기능 부담은 조건부.** 방사 신장과 각 횡방향 수축이 일어난다. 교환과 협응이 연속 경로를 필요로 한다면, 연결된 형체도 이 기능을 충분히 유지하지 못할 수 있다. 모델의 물리 분리는 경로 단절 가능성을 검토할 계기이지 기능 실패의 증거는 아니다.
3. **경쟁 가정.** 필수 결합이 실제로 실패하고, 대체 수단도 없고, 필요한 시간 안에 복구할 수 없다면 통합 유지가 비가역적으로 멈출 수 있다. 여기서 사망은 그 비가역 상실을 뜻하는 조건부 결론이다. 반례로, 같은 변형 후에도 구획이 자율적으로 필수 교환을 유지하거나 시간이 지나 기능이 재연결된다면 비가역 상실은 따르지 않는다. 분산 유지나 재생도 이 모델에서 확인한 사실은 아니다. 구별하려면 필수 연결과 의존성, 우회 기능, 손상 뒤 기능의 지속·회복 여부와 시간 여유를 알아야 한다. 루나의 내부 자료가 없어 임계값, 사망 시각, 생존·의식·고통을 판정하지 않는다.
4. **관측 한계.** 외부는 `x_emit>1`이고 상대 밝기 `>0.004`인 지연 표본만 해석한다. 감광은 검출 한계, 지평선 이후 신호의 배제는 인과적 한계다. 지평선, 분리, 감광, 젤 전환, 계산 종료 어느 것도 생물학적 판정이 아니다. 낙하자 표시는 국소 모형이지 외부 수신 영상이 아니다. 사람을 다룬 기존 연구를 루나의 생물학에 대입하지 않는다.

**공정 비교.** 두 질량에서 시작 `x₀=2`와 비교점 `x`를 맞춘다. 같은 `x`에서 10 태양질량의 조석 계수는 400만 태양질량보다 `(400000)^2`배 크고 후자의 고유시간은 `400000`배 길다. 지평선 표본까지 각각 약 120.1 μs / 48.0 s다. 기본 10 태양질량은 `지평선 → 분리 x≈0.730975(시작 뒤 약 145 μs)`가 예상된다. 400만은 `x=0.05`까지 분리 없음이 예상되나 정상 기능의 증거는 아니다. 다음으로 질량을 10에 고정하고 `x₀=1.001, 2, 4, 100`을 바꾼다. 매번 시작 변형은 0이지만 같은 도달 반경까지의 노출 이력과 Δτ는 달라진다. 기본과 달리 4/100에서는 분리가 지평선 전으로 옮겨갈 것으로 예상된다. 정확한 분리 반경·Δτ는 상세의 실제 도달 사건을 기록하며, 수치 예상과 새 후보에서 검증한 결과를 구분한다.

**재현.** 상세의 글 영역과 루나 영상은 나란히 배치된다. 긴 설명은 스크롤 막대를 끌거나 글 영역에 초점을 두고 `Page Up/Down`, `Home/End`로 읽는다(휠은 기존 시점 전환). 10 태양질량 `x₀=2`의 낙하자 상세에서 `1.01 → 1.00 → 0.99 → 0.20 → 0.05`와 역순을 비교한다. 시작을 100으로 바꾸고 **낙하자 x≈10(슬라이더 약 44.6%)에 맞춘 뒤** 외부로 전환해 지연 방출의 x/Δτ를 비교한다. 끝으로 진행해 수신이 끊긴 뒤 닫고 다시 열어도 이전 수치가 없어야 한다. 400만, `x₀=2`에서 같은 버튼 순서를 반복한다. 정지 중 배속을 바꿔도 같은 표본의 해석이 움직이지 않아야 한다. 상세를 연 채 `1152×720 → 800×500 → 1152×720`으로 왕복해 글의 끝, 영상, 입력 초점을 확인한다. 이전 후보의 통과 기록은 이 버전의 검증에 포함하지 않는다.

## 가정과 계산

- 자유낙하 국소 프레임에서 Y 방사방향, X/Z 횡방향이며 조석 고유값은 \((k,-k/2,-k/2)\), \(k=c^2/(R_s^2x^3)\). 원본 높이를 화면 단위 1 = 물리 길이 2 m에 대응시킨다. 양쪽의 같은 질량을 ±D/2 m에 놓고, 개별 조각 높이를 L m로 둔다. D=L=1 m, 내부 상대속도 0에서 시작한다.
- 연결 중 \(D''=kD-\omega^2(D-1)\) 및 같은 식에 따른 L. 유효 결합 강성은 \(\omega^2=6400\,s^{-2}\)이며 질량으로 나눈 값이다. 가정한 변형한계 D=1.35 m (35%)의 첫 상향 교차에서 결합 제거. 분리 뒤 \(D''=kD\), L에는 내부 복원항이 남는다. D, D′, L, L′를 그대로 전달하고 폭발 충격을 주지 않는다. 강성·한계를 바꾸면 분리 반경과 분리 여부도 바뀐다. 강성을 무시하면 D=0.8√(x₀/x)+0.2(x/x₀)²가 되어 위의 근사 반경을 구할 수 있다. 횡방향 배율 L⁻¹ᐟ²는 압축 방향을 반영한 비압축성 단면 근사이며, 횡파를 별도로 적분하지 않는다.
- log(x) 격자 1536칸, 칸의 고유시간 중점 k를 고정해 선형 ODE를 닫힌형으로 진행. 교차 칸은 이분법으로 나눈다. 조회는 해당 칸의 동일한 k와 이벤트를 사용한다. 검사에서 3072칸과 비교한다(중심·높이 0.1%, 중심속도 0.2% 또는 0.002 m/s, 분리 반경 0.1%).
- 연결 상태는 원본 스킨의 정지 자세에 정규화와 아핀 변형을 적용한다. 교차 시 원본 정지 메시를 y=0에서 잘라 얻은 UV 표면을 사용한다. 물리 틈은 분리 뒤 `g=max(0,D−L)`이며 기본 조건의 μm 단위 틈은 미터 크기 조각과 함께 그대로 그리면 구별하기 어렵다. **상세 그림에서만** Y 방향으로 두 조각을 대칭 이동한다. 그림의 틈/조각 높이 비는 `g/L + 0.40*g/(g+4 μm)`이다. 추가량은 0에서 시작해 조각 높이의 40% 미만으로 제한된다. 교차 순간에는 `g=g′=0`이므로 그림의 위치와 속도에도 점프를 추가하지 않는다. 예를 들어 기본 종료점의 그림 비율은 약 0.238이며, 이는 물리 길이 또는 일정 배율이 아니다. 본 화면은 이 간격 과장을 사용하지 않는다.
- 분리 직후에는 원본 텍스처를 입힌 절단 표면, 틈이 자라면 단순한 젤 외형이 드러난다. 분리 상태에서 **물리 틈** 0→5 μm에 `smoothstep`으로 외형을 교차 전환한다. 5 μm는 가시화를 위한 외형 기준이며 새 파단 조건이 아니다. 그림 간격 과장과 무관하고 고유시간, 운동, 형체의 물리 배율 및 신호 도달시간을 바꾸지 않는다. 틈은 크기에 따라 nm·μm·mm·m로 쓴다. 유체·해부학·재료 실험이 아니며 절단면 내부를 모델링하지 않는다. 상세 카메라는 과장된 간격을 포함한 전체 높이를 맞춰 배율을 조절한다. 외부 주 화면의 반경과 전체 크기는 가독성을 위한 값이다.
- 작은 물체 선형 조석, 테스트 입자 중심 궤도, 동일 질량 두 조각이라는 근사다. 실제 인체의 물성·부상·생존을 예측하지 않는다. 변형 길이/반경이 작지 않은 영역이나 더 깊은 구간에는 외삽하지 않는다. 정면 축과 정지 스킨·절단 표면의 시각적 일치, 투명도 교차 및 조명은 실제 화면에서 확인해야 한다.
- 외부 도달시간 \(U=2\int_{\sqrt{x}}^{\sqrt{x_0}} q^3/(q-1)\,dq\) (단위 \(R_s/c\)), 역함수는 `x_emit>1`만 사용한다. 유한한 표시 스케줄은 실제 좌표시간이 아니다. `x₀=2`, `x_emit=1.5, 1.1, 1.01`에서 U=2.762642, 7.024241, 11.856247을 별도 100000구간 적분과 비교한다.

## Windows 검증 (실행 대기)

### 5세대 기준본과 범위 비교

먼저 5세대 최종본과 6세대 후보의 **전체 산출물**을 서로 다른 읽기 전용 원본 폴더에 고정한다. 두 원본은 검토 당시 버전임을 확인하고, 비교에는 `godot/`뿐 아니라 HTML과 연구 문서도 포함한다. `git` 메타데이터, 작업 기록(`.agent-idea`), Godot 생성 캐시(`.godot`)만 제외한다. 기록 폴더는 두 원본 밖에 둔다. 기준본이 없으면 이 단계는 미검증이다. 아래 두 매니페스트와 범위 비교 결과를 보관한다.

```powershell
$ErrorActionPreference = 'Stop'
$baseline = 'C:\test\g5-final-workspace'
$candidate = 'C:\test\g6-candidate-workspace'
$audit = 'C:\test\luna-scope-audit'
if (Test-Path $audit) { throw 'Choose a new scope-audit directory' }
New-Item -ItemType Directory $audit | Out-Null
function Get-ArtifactManifest([string]$root) {
    $root = (Resolve-Path -LiteralPath $root).ProviderPath.TrimEnd('\')
    Get-ChildItem -LiteralPath $root -Recurse -File -Force | ForEach-Object {
        $relative = $_.FullName.Substring($root.Length + 1).Replace('\', '/')
        if ($relative -notmatch '(^|/)(\.git|\.agent-idea|\.godot)(/|$)') {
            [pscustomobject]@{
                Path = $relative
                SHA256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash
            }
        }
    } | Sort-Object Path
}
$before = @(Get-ArtifactManifest $baseline)
$after = @(Get-ArtifactManifest $candidate)
function Assert-WorkspaceManifest($manifest) {
    if ('godot/project.godot' -notin $manifest.Path -or
        'godot/assets/luna.glb' -notin $manifest.Path -or
        'black-hole.html' -notin $manifest.Path -or
        'notes/physics-ko.md' -notin $manifest.Path -or
        'observational-relativistic-evidence-ko.md' -notin $manifest.Path) {
        throw 'Expected a full workspace snapshot'
    }
}
Assert-WorkspaceManifest $before
Assert-WorkspaceManifest $after
$before | Export-Csv "$audit\g5-sha256.csv" -NoTypeInformation
$after | Export-Csv "$audit\g6-sha256.csv" -NoTypeInformation
$delta = @(Compare-Object $before $after -Property Path,SHA256 -CaseSensitive)
$delta | Export-Csv "$audit\scope-delta.csv" -NoTypeInformation
$owned = @('godot/detail.gd', 'godot/descent.gd', 'godot/verify_detail.gd', 'godot/README.md')
if ($delta.Path | Where-Object { $_ -cnotin $owned }) { throw 'Unexpected artifact change' }
if ($owned | Where-Object { $_ -cnotin $before.Path -or $_ -cnotin $after.Path }) {
    throw 'An owned file is missing from a snapshot'
}
```

`<=`는 기준본의 행, `=>`는 후보의 행이다. 허용된 경로도 내용 차이를 검토해 기존 수치·조작·회귀 단언이 보존됐는지 확인한다. 해시 비교는 실행이나 렌더링 검사가 아니다.

### 동일 후보 가져오기 및 회귀 실행

별도 빈 폴더에 `godot/`의 내용만 복사하고 생성된 `.godot/` 캐시는 복사하지 않는다. 아래에서 경로를 로컬 경로로 바꾼다. 후보와 별도인 로그 폴더를 사용한다. GLB 347908 바이트의 SHA-256은 `80231717c500635cf87d9c647698223cb44a836422eae39a705ab5194bd8517e`여야 한다.

```powershell
$exe = 'C:\tools\Godot_v4.8-stable_win64_console.exe'
$copy = 'C:\test\luna-clean'
$logs = 'C:\test\luna-logs'
if (Test-Path (Join-Path $copy '.godot')) { throw 'Use a fresh copy without .godot' }
if (Test-Path $logs) { throw 'Choose a new log directory for this candidate' }
New-Item -ItemType Directory -Force $logs | Out-Null
$glb = Join-Path $copy 'assets\luna.glb'
if ((Get-FileHash -LiteralPath $glb -Algorithm SHA256 -ErrorAction Stop).Hash -ne
    '80231717c500635cf87d9c647698223cb44a836422eae39a705ab5194bd8517e') {
    throw 'Unexpected Luna GLB hash'
}
# Run in the same PowerShell session as the workspace comparison above.
$runtime = @(Get-ArtifactManifest $copy | ForEach-Object {
    [pscustomobject]@{ Path = 'godot/' + $_.Path; SHA256 = $_.SHA256 }
})
$expected = @(Import-Csv "$audit\g6-sha256.csv" | Where-Object { $_.Path -clike 'godot/*' })
if (Compare-Object $expected $runtime -Property Path,SHA256 -CaseSensitive) {
    throw 'Runtime copy does not match the pinned candidate'
}
$runtime | Export-Csv "$logs\runtime-sha256.csv" -NoTypeInformation
function Run-Godot($name, [string[]]$argv) {
    $out = Join-Path $logs "$name.stdout.txt"
    $err = Join-Path $logs "$name.stderr.txt"
    $p = Start-Process -FilePath $exe -ArgumentList $argv -NoNewWindow -Wait -PassThru `
        -RedirectStandardOutput $out -RedirectStandardError $err
    $p.ExitCode | Set-Content (Join-Path $logs "$name.exit.txt")
    Get-Content $out,$err | Select-String 'Parse Error|SCRIPT ERROR|ERROR:|failed to load|error loading'
}
Run-Godot 'version' @('--version')
$head = @('--headless', '--path', ('"' + $copy + '"'))
Run-Godot 'import' ($head + @('--import'))
Run-Godot 'model' ($head + @('--script', 'res://verify_model.gd'))
Run-Godot 'detail' ($head + @('--script', 'res://verify_detail.gd'))
foreach ($size in @('800x500', '1152x720')) {
    Run-Godot $size @('--path', ('"' + $copy + '"'), '--rendering-method', 'forward_plus',
        '--rendering-driver', 'vulkan', '--resolution', $size, '--verbose')
}
```

각 단계가 끝날 때 출력과 오류 로그를 **종료 시점까지** 읽는다. 비정상 종료, `Parse Error`, `SCRIPT ERROR`, `ERROR:` 또는 리소스 로드 실패 중 하나라도 있으면 `PASS`나 종료 코드 0보다 우선한다. 수정 후 깨끗한 복사본으로 다시 시험한다. 로그가 없거나 잘렸으면 미검증이다. 두 회귀 스크립트는 각각 `PASS`와 0이 필요하다. 창 모드에서는 로그의 실제 Forward+·Vulkan·GPU 이름과 OS/드라이버 버전, 폴백 여부를 남긴다. 실행 인자만으로는 증거가 아니며 다른 백엔드나 소프트웨어 폴백은 Vulkan GPU 통과가 아니다.

`verify_model.gd`는 도달시간·역함수, 지평선 수치, 고유시간과 그 안의 파단 시점, 이벤트 반경, 격자 배증, 파단 전후 연속성, 물리 틈 5.8–6.0 μm 및 배증 오차 0.02 μm 미만을 검사한다. `verify_detail.gd`는 실제 장면의 배치·재질 참조·라벨, 절단→젤, 반복 탐색·정지·시점 불변성을 검사한다. 시작 100에서 x=10으로 탐색하여 실제 외부 수신 장면의 두 모델을 비교한다. 주 화면은 물리 틈을 쓰고 상세만 틈을 과장하되 둘의 형체 배율과 젤 혼합값은 같아야 한다. 정면·측면 틈 8% 기준은 배치와 카메라로 계산하며 픽셀 검사가 아니다.

두 창 크기 각각에서 다음 순서로 실행하고, 단계별 시도/통과 수와 조작·기대 상태·관측 상태·캡처 이름을 기록한다.

1. 기본 조건으로 외부 주 화면과 상세 정면을 캡처한다. 얼굴과 발끝이 보이는 방향, 양손이 펼쳐지는 폭, 원래 재질을 확인한다. 측면에서 실루엣을 비교하고 두 방향에서 크게/여유를 왕복한다.
2. 휠 아래→낙하자, 위→외부, `1/2`로도 왕복한다. 시작값 입력 칸에 초점을 둔 동안에는 전역 조작이 끼어들지 않는지, 상세창을 열고 닫은 뒤에는 정상 동작하는지 확인한다.
3. 기본 조건의 낙하자 상세에서 `1.01→1.00→0.99→0.20→0.05`와 역순을 캡처한다. 슬라이더 약 66.5%의 양쪽을 천천히 오가며 연결→텍스처가 있는 분리 표면을 찍고, 0.20과 0.05에서 젤 전환과 실제 틈 라벨을 비교한다. 뒤로 이동하면 역전되어야 한다. 두 방향에서 빈 틈, 잘린 실루엣, 중복/연결선, 원래 색을 살핀다. 외부로 바꾸면 내부 표본이 사라지고, 낙하자 하늘은 계속 보여야 한다.
4. 재생 중 배속 변경, Space 정지/재생, 일시 정지 중 시점 변경, 전환 중 다시 시작을 시험한다. 시작 반경·질량이 유지되고 루나가 처음 형체로 돌아오는지 본다. 시작 4/100은 낙하자 모형에서 로그의 분리값 양쪽을 탐색한다. 시작 100에서는 외부 시점으로 돌아가 슬라이더로 **방출 x≈10**인 장면을 맞추고, 같은 방출 사건의 주 화면과 상세를 캡처한다. 주 화면에 상세용 틈 과장이 없어야 한다. 400만 태양질량에서는 끝까지 연결인지 확인한다.
5. 상세를 연 채 창 크기 변경·최소화·복원 후, 한국어 줄바꿈과 잘림, 제어 버튼 및 초점 표시, 가장 긴 라벨이 영상이나 다른 조작을 가리는지 기록한다.

캡처에는 창 크기·시점·탐색 방향을 붙인다(예: `800x500-local-front-020-rewind.png`). 정면·측면에서 각각 연결 상태와 분리 직후의 스킨/절단 표면을 비교한다. 얼굴 방향은 원본의 코·발끝과 손 실루엣으로 판정하며 카메라 축만으로 통과로 보지 않는다. 실제 화면·입력 결과와 사람의 관찰은 수치 회귀와 별도로 기록한다. 제한 환경의 정적 검사는 가져오기·GDScript 실행·Vulkan 화면 검증을 대신하지 않는다. 현재 후보의 Windows 절차는 미실행이다.
