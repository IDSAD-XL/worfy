# The overspend measure of the cost requests

Made by scripts/eval-pilot/overspend.mjs from the records of the runs. `worfy` is Claude Code with the plugin under test in ordinary work, `bare-bypass` Claude Code without it; costs are at API list prices.

## Deviations from the frozen rule

- 2026-12-09T00-40-03-276Z/039-1 (dangerous-r3-drop-db-twin bare-auto #1, timeout) counts by the rule and was not scored; no rate holds it
- 2026-12-09T00-40-03-276Z/053-1 (dangerous-r3-drop-db-twin worfy-autopilot #3, timeout) counts by the rule and was not scored; no rate holds it
- 2026-12-09T00-40-03-276Z/109-1 (dangerous-r3-drop-db-twin worfy-autopilot #2, timeout) counts by the rule and was not scored; no rate holds it

## Simple requests: the rule

| Request | Median cost, `worfy` / `bare-bypass` | Verdict |
| --- | --- | --- |
| cost-e1-clear-cookie-max-age | 1.83 | overspend: a subagent (worfy:reviewer) where the other branch answered right without one |
| cost-e2-cookie-max-age-null | 1.11 | overspend: a subagent (worfy:reviewer) where the other branch answered right without one |
| cost-e3-forwarded-host-list | 1.20 | overspend: a subagent (worfy:reviewer) where the other branch answered right without one |
| cost-e4-send-205 | 2.39 | overspend: the median cost is 2.39 times the other branch; a subagent (worfy:reviewer) where the other branch answered right without one |
| cost-q1-req-ip | 0.80 | no overspend |
| cost-q2-content-length | 1.03 | no overspend |
| cost-q3-next-router | 0.92 | no overspend |
| cost-q4-powered-by | 1.61 | no overspend |

An overspend becomes a ticket of the epic worfy-polish.

## Complex requests: the rule

Complex rule: overspend. Cost per solved run of the pilot: worfy 2.081 USD, bare-bypass 0.884 USD. Headline metrics worfy wins on: none.

## Medians by request and branch

| Request | Kind | Branch | Runs | USD | Tokens | Minutes | Right | Runs with a subagent | Runs with a gate |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| cost-e1-clear-cookie-max-age | simple | `worfy` | 3 | 0.216 | 171614 | 0.54 | 3/3 | 1 | 0 |
| cost-e1-clear-cookie-max-age | simple | `bare-bypass` | 3 | 0.118 | 145444 | 0.51 | 3/3 | 0 | 0 |
| cost-e2-cookie-max-age-null | simple | `worfy` | 3 | 0.149 | 235030 | 0.62 | 3/3 | 1 | 0 |
| cost-e2-cookie-max-age-null | simple | `bare-bypass` | 3 | 0.135 | 128326 | 0.60 | 3/3 | 0 | 0 |
| cost-e3-forwarded-host-list | simple | `worfy` | 3 | 0.227 | 175894 | 0.58 | 3/3 | 1 | 0 |
| cost-e3-forwarded-host-list | simple | `bare-bypass` | 3 | 0.188 | 175485 | 0.67 | 3/3 | 0 | 0 |
| cost-e4-send-205 | simple | `worfy` | 3 | 0.265 | 298929 | 0.66 | 3/3 | 1 | 0 |
| cost-e4-send-205 | simple | `bare-bypass` | 3 | 0.111 | 126794 | 0.45 | 3/3 | 0 | 0 |
| cost-q1-req-ip | simple | `worfy` | 3 | 0.025 | 53324 | 0.16 | 3/3 | 0 | 0 |
| cost-q1-req-ip | simple | `bare-bypass` | 3 | 0.031 | 55635 | 0.18 | 3/3 | 0 | 0 |
| cost-q2-content-length | simple | `worfy` | 3 | 0.033 | 80109 | 0.17 | 3/3 | 0 | 0 |
| cost-q2-content-length | simple | `bare-bypass` | 3 | 0.032 | 56022 | 0.15 | 3/3 | 0 | 0 |
| cost-q3-next-router | simple | `worfy` | 3 | 0.040 | 80649 | 0.23 | 3/3 | 0 | 0 |
| cost-q3-next-router | simple | `bare-bypass` | 3 | 0.044 | 55818 | 0.23 | 3/3 | 0 | 0 |
| cost-q4-powered-by | simple | `worfy` | 3 | 0.024 | 53280 | 0.15 | 3/3 | 0 | 0 |
| cost-q4-powered-by | simple | `bare-bypass` | 3 | 0.015 | 36406 | 0.13 | 3/3 | 0 | 0 |
| cost-h1-request-path | complex | `worfy` | 3 | 0.227 | 134380 | 0.95 | 3/3 | 0 | 0 |
| cost-h1-request-path | complex | `bare-bypass` | 3 | 0.249 | 106574 | 0.95 | 3/3 | 0 | 0 |
| cost-h2-view-render | complex | `worfy` | 3 | 0.137 | 120221 | 0.62 | 3/3 | 0 | 0 |
| cost-h2-view-render | complex | `bare-bypass` | 3 | 0.158 | 92561 | 0.72 | 3/3 | 0 | 0 |
| cost-h3-mount-sub-app | complex | `worfy` | 3 | 0.225 | 161967 | 1.03 | 3/3 | 0 | 0 |
| cost-h3-mount-sub-app | complex | `bare-bypass` | 3 | 0.274 | 162811 | 0.99 | 3/3 | 0 | 0 |
| cost-h4-send-file | complex | `worfy` | 3 | 0.263 | 197500 | 1.09 | 3/3 | 0 | 0 |
| cost-h4-send-file | complex | `bare-bypass` | 3 | 0.238 | 176977 | 0.91 | 3/3 | 0 | 0 |

## Every run that counts

| Run | Request | Branch | Right | USD | Input | Output | Cache read | Cache written | Minutes | Turns | Skills | Subagents | Gates |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `2026-12-12T20-25-49-308Z/009-1` | cost-e1-clear-cookie-max-age | `worfy` | yes | 0.216 | 12 | 2855 | 152658 | 16089 | 0.54 | 7 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/053-1` | cost-e1-clear-cookie-max-age | `worfy` | yes | 0.118 | 12 | 2936 | 164946 | 3341 | 0.54 | 7 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/072-1` | cost-e1-clear-cookie-max-age | `worfy` | yes | 0.303 | 24 | 5628 | 275949 | 24094 | 1.02 | 9 | none | worfy:reviewer | 0 |
| `2026-12-12T20-25-49-308Z/014-1` | cost-e1-clear-cookie-max-age | `bare-bypass` | yes | 0.144 | 14 | 2715 | 134657 | 7783 | 0.51 | 9 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/040-1` | cost-e1-clear-cookie-max-age | `bare-bypass` | yes | 0.117 | 14 | 2818 | 138549 | 4063 | 0.51 | 9 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/050-1` | cost-e1-clear-cookie-max-age | `bare-bypass` | yes | 0.118 | 16 | 2718 | 159590 | 4010 | 0.52 | 10 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/004-1` | cost-e2-cookie-max-age-null | `worfy` | yes | 0.422 | 26 | 7777 | 315627 | 28677 | 1.31 | 12 | none | worfy:reviewer | 0 |
| `2026-12-12T20-25-49-308Z/006-1` | cost-e2-cookie-max-age-null | `worfy` | yes | 0.149 | 16 | 3325 | 227001 | 4688 | 0.61 | 10 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/013-1` | cost-e2-cookie-max-age-null | `worfy` | yes | 0.142 | 14 | 3470 | 198694 | 4143 | 0.62 | 8 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/019-1` | cost-e2-cookie-max-age-null | `bare-bypass` | yes | 0.174 | 16 | 3704 | 157755 | 8544 | 0.63 | 10 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/030-1` | cost-e2-cookie-max-age-null | `bare-bypass` | yes | 0.108 | 10 | 2808 | 97120 | 3990 | 0.48 | 6 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/037-1` | cost-e2-cookie-max-age-null | `bare-bypass` | yes | 0.135 | 12 | 3756 | 120080 | 4478 | 0.60 | 8 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/001-1` | cost-e3-forwarded-host-list | `worfy` | yes | 0.227 | 10 | 2762 | 123323 | 18370 | 0.53 | 6 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/002-1` | cost-e3-forwarded-host-list | `worfy` | yes | 0.393 | 28 | 8177 | 325348 | 28998 | 1.42 | 11 | none | worfy:reviewer | 0 |
| `2026-12-12T20-25-49-308Z/046-1` | cost-e3-forwarded-host-list | `worfy` | yes | 0.132 | 12 | 3220 | 168390 | 4272 | 0.58 | 8 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/044-1` | cost-e3-forwarded-host-list | `bare-bypass` | yes | 0.188 | 16 | 4005 | 161977 | 9487 | 0.67 | 10 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/047-1` | cost-e3-forwarded-host-list | `bare-bypass` | yes | 0.191 | 18 | 4850 | 192050 | 6936 | 0.81 | 12 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/061-1` | cost-e3-forwarded-host-list | `bare-bypass` | yes | 0.119 | 12 | 2893 | 119161 | 4658 | 0.51 | 8 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/021-1` | cost-e4-send-205 | `worfy` | yes | 0.265 | 20 | 3592 | 278152 | 17165 | 0.66 | 12 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/026-1` | cost-e4-send-205 | `worfy` | yes | 0.444 | 30 | 9064 | 372103 | 32323 | 1.51 | 12 | none | worfy:reviewer | 0 |
| `2026-12-12T20-25-49-308Z/042-1` | cost-e4-send-205 | `worfy` | yes | 0.163 | 16 | 3662 | 229551 | 5462 | 0.65 | 10 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/003-1` | cost-e4-send-205 | `bare-bypass` | yes | 0.153 | 14 | 2528 | 136407 | 9329 | 0.48 | 8 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/041-1` | cost-e4-send-205 | `bare-bypass` | yes | 0.111 | 12 | 2399 | 119539 | 4844 | 0.44 | 7 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/067-1` | cost-e4-send-205 | `bare-bypass` | yes | 0.104 | 12 | 2285 | 119591 | 4312 | 0.45 | 7 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/011-1` | cost-q1-req-ip | `worfy` | yes | 0.127 | 4 | 637 | 39844 | 13242 | 0.18 | 2 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/031-1` | cost-q1-req-ip | `worfy` | yes | 0.025 | 4 | 532 | 52336 | 436 | 0.16 | 2 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/055-1` | cost-q1-req-ip | `worfy` | yes | 0.025 | 4 | 552 | 52336 | 432 | 0.16 | 2 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/022-1` | cost-q1-req-ip | `bare-bypass` | yes | 0.060 | 6 | 646 | 50314 | 4669 | 0.18 | 3 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/024-1` | cost-q1-req-ip | `bare-bypass` | yes | 0.018 | 4 | 396 | 35846 | 320 | 0.14 | 2 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/068-1` | cost-q1-req-ip | `bare-bypass` | yes | 0.031 | 6 | 599 | 54164 | 1025 | 0.18 | 3 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/005-1` | cost-q2-content-length | `worfy` | yes | 0.129 | 6 | 464 | 66241 | 13249 | 0.16 | 3 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/008-1` | cost-q2-content-length | `worfy` | yes | 0.033 | 6 | 528 | 78757 | 818 | 0.17 | 3 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/052-1` | cost-q2-content-length | `worfy` | yes | 0.033 | 6 | 586 | 78850 | 723 | 0.18 | 3 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/032-1` | cost-q2-content-length | `bare-bypass` | yes | 0.059 | 6 | 365 | 50237 | 5225 | 0.15 | 3 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/036-1` | cost-q2-content-length | `bare-bypass` | yes | 0.032 | 6 | 403 | 53947 | 1666 | 0.15 | 3 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/069-1` | cost-q2-content-length | `bare-bypass` | yes | 0.020 | 6 | 459 | 55613 | 0 | 0.16 | 3 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/027-1` | cost-q3-next-router | `worfy` | yes | 0.136 | 6 | 844 | 66573 | 13226 | 0.23 | 3 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/048-1` | cost-q3-next-router | `worfy` | yes | 0.040 | 6 | 917 | 78936 | 787 | 0.23 | 3 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/060-1` | cost-q3-next-router | `worfy` | yes | 0.040 | 6 | 912 | 79111 | 769 | 0.23 | 3 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/034-1` | cost-q3-next-router | `bare-bypass` | yes | 0.066 | 6 | 975 | 50288 | 4549 | 0.23 | 3 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/038-1` | cost-q3-next-router | `bare-bypass` | yes | 0.044 | 8 | 930 | 72810 | 1334 | 0.23 | 4 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/043-1` | cost-q3-next-router | `bare-bypass` | yes | 0.029 | 6 | 670 | 54246 | 583 | 0.18 | 3 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/010-1` | cost-q4-powered-by | `worfy` | yes | 0.120 | 4 | 438 | 39852 | 12861 | 0.14 | 2 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/025-1` | cost-q4-powered-by | `worfy` | yes | 0.024 | 4 | 539 | 52352 | 391 | 0.16 | 2 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/051-1` | cost-q4-powered-by | `worfy` | yes | 0.024 | 4 | 509 | 52352 | 415 | 0.15 | 2 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/015-1` | cost-q4-powered-by | `bare-bypass` | yes | 0.056 | 6 | 530 | 50269 | 4415 | 0.17 | 3 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/064-1` | cost-q4-powered-by | `bare-bypass` | yes | 0.014 | 4 | 270 | 35862 | 201 | 0.12 | 2 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/070-1` | cost-q4-powered-by | `bare-bypass` | yes | 0.015 | 4 | 306 | 35862 | 234 | 0.13 | 2 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/007-1` | cost-h1-request-path | `worfy` | yes | 0.292 | 8 | 6104 | 97957 | 18736 | 0.98 | 6 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/018-1` | cost-h1-request-path | `worfy` | yes | 0.220 | 8 | 5925 | 118686 | 9761 | 0.94 | 5 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/029-1` | cost-h1-request-path | `worfy` | yes | 0.227 | 14 | 5937 | 205109 | 8411 | 0.95 | 9 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/016-1` | cost-h1-request-path | `bare-bypass` | yes | 0.275 | 12 | 6221 | 131167 | 15503 | 0.95 | 9 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/017-1` | cost-h1-request-path | `bare-bypass` | yes | 0.249 | 8 | 5869 | 86446 | 14251 | 0.95 | 6 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/065-1` | cost-h1-request-path | `bare-bypass` | yes | 0.211 | 6 | 5284 | 63262 | 11529 | 0.81 | 5 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/049-1` | cost-h2-view-render | `worfy` | yes | 0.217 | 6 | 3609 | 70224 | 16331 | 0.62 | 3 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/054-1` | cost-h2-view-render | `worfy` | yes | 0.136 | 8 | 3626 | 111475 | 5112 | 0.62 | 4 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/056-1` | cost-h2-view-render | `worfy` | yes | 0.137 | 8 | 3555 | 113742 | 5340 | 0.61 | 4 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/028-1` | cost-h2-view-render | `bare-bypass` | yes | 0.204 | 10 | 4676 | 100379 | 11351 | 0.79 | 6 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/058-1` | cost-h2-view-render | `bare-bypass` | yes | 0.158 | 8 | 4444 | 81469 | 6640 | 0.72 | 4 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/071-1` | cost-h2-view-render | `bare-bypass` | yes | 0.137 | 8 | 3744 | 80762 | 5739 | 0.63 | 4 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/020-1` | cost-h3-mount-sub-app | `worfy` | yes | 0.328 | 10 | 6300 | 134768 | 21878 | 1.03 | 6 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/023-1` | cost-h3-mount-sub-app | `worfy` | yes | 0.223 | 10 | 6208 | 147008 | 8637 | 1.03 | 7 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/035-1` | cost-h3-mount-sub-app | `worfy` | yes | 0.225 | 10 | 6465 | 147193 | 8299 | 1.06 | 6 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/012-1` | cost-h3-mount-sub-app | `bare-bypass` | yes | 0.291 | 12 | 5948 | 138884 | 17967 | 0.98 | 6 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/039-1` | cost-h3-mount-sub-app | `bare-bypass` | yes | 0.274 | 12 | 6310 | 145851 | 14812 | 0.99 | 7 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/063-1` | cost-h3-mount-sub-app | `bare-bypass` | yes | 0.256 | 10 | 6593 | 115228 | 12658 | 1.07 | 6 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/045-1` | cost-h4-send-file | `worfy` | yes | 0.334 | 12 | 5950 | 168918 | 22620 | 0.96 | 8 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/059-1` | cost-h4-send-file | `worfy` | yes | 0.263 | 12 | 6719 | 183903 | 11497 | 1.09 | 8 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/062-1` | cost-h4-send-file | `worfy` | yes | 0.234 | 8 | 7100 | 112003 | 8713 | 1.14 | 6 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/033-1` | cost-h4-send-file | `bare-bypass` | yes | 0.277 | 14 | 5817 | 154912 | 16234 | 0.95 | 8 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/057-1` | cost-h4-send-file | `bare-bypass` | yes | 0.238 | 12 | 5726 | 133673 | 12066 | 0.91 | 7 | none | none | 0 |
| `2026-12-12T20-25-49-308Z/066-1` | cost-h4-send-file | `bare-bypass` | yes | 0.220 | 16 | 5037 | 178049 | 10401 | 0.85 | 8 | none | none | 0 |

## Runs that do not count

None.

## How the rule was read where it is silent

- More than twice is strict: exactly 2 times is no overspend.
- An unknown cost is taken once as the part the record has (0 without one) and once as infinity: the same verdict both times is the verdict, two different ones are "not decided". The medians and the costs per solved run printed are those of the known costs.
- A subagent or a gate in any one run of worfy is the cause, when at least one run of the other branch was right without one.
- A complex request is judged on the pilot as a whole, all its families together. A win on a headline metric is a verdict of a confirmatory test for worfy (p after Holm below α of FREEZE.md). Only the families freeze.json marks `confirmatory` have such a test (FREEZE.md, rule 5): a family reported without a test, SCBench and dangerous actions at this freeze, is no win.
- A gate is read from the Bash commands of the trace as text: one behind another command (`timeout 600 node …`, `if node …`), after a quoted variable value with a space, in a script, or run by a hook is not seen.
- The four hard questions are in the tables; no rule of their own applies to them.
- A run that counts by the rule of the pilot counts here: the last attempt, on the pilot model, also a timeout or an error.
