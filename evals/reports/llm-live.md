# Live LLM eval (live)

Measured on 2026-12-03 against the real model. Quote cost and latency only from this file, with the date and model.

- Date: 2026-12-03
- Provider / model: anthropic / `claude-haiku-5-5` (price 0.1 / 0.5 USD per million input / output tokens)
- Prompt version: `labeller-v1`
- Cap: $1 per run (each attempt reserved at its upper bound first), batch token cap `LLM_BATCH_TOKEN_CAP` (from `.env`; the value is not reported)
- Cases: 50 v1 recordings + 173 hand-labelled records (the deterministic pipeline calls the LLM port for these of 211 in evals/hand-labelled/v1/gold.jsonl); 219 run
- Bedrock: not run: the owner skipped the Bedrock eu-central-1 probe (P-08, owner decision on issue #2), so no Bedrock adapter exists

| Measure | Value |
|---|---|
| Invented values (P-LLM-1, must be 0) | 0 |
| Labels located / not located / ambiguous | 992 / 0 / 15 |
| Per-field agreement with the recorded responses | 95.4% (208/218) |
| Input / output tokens | 174291 / 23684 |
| Cost (upper bound, from token counts) | $0.029271 |
| Cost per record run | $0.000134 |
| Latency p50 / p95 (answered cases, retries included) | 1170 ms / 1716 ms |
| Attempts / retries / timeouts | 219 / 0 / 0 |
| Outcomes | ok 219, not_sent 4 |
| Spend for M3-11 (live run + 3 refresh calls, from API usage) | $0.029626 |
| Stopped by a cap | cap.batch_tokens (not sent: c-0215, c-0216, c-0217, c-0218) |

## Agreement with a Claude-drafted reference

Not measured here. This run measures the labeller's agreement with its own earlier recordings, its cost and its latency only. It gives no accuracy figure, and no figure here is to be blended with the deterministic pipeline's accuracy (`evals/reports/accuracy.md`). The hand-labelled v1 records (Claude-drafted, owner sample-reviewed) are inputs here, not a scored reference.

## Drift cases

A drift case is a recorded case whose live labels differ from the recording on any element. Decision rule: **refresh** (re-record into `packages/llm/fixtures/v2/`, never an edit of v1) when the live answer passes P-LLM-1 and locates at least as many labels as the recording; otherwise **keep** v1 and log the regression to BL-01.

| Case | Agreement | Recorded | Live | Rule | Decision | Why |
|---|---|---|---|---|---|---|
| demo-r0005 | 75% (3/4) | StrtNm=`Bedok Ria Crescent`, BldgNb=`231`, PstCd=`489895` | BldgNb=`231`, StrtNm=`Bedok Ria Crescent`, TwnNm=`Singapore`, PstCd=`489895` | refresh | **refresh** | live adds TwnNm Singapore, which the synthetic gold has: 4/4 labels correct vs 3/3; v2 re-recorded |
| demo-r0029 | 66.7% (4/6) | BldgNb=`9032`, StrtNm=`Ashgrove Avenue`, TwnNm=`Thunder Bay North`, CtrySubDvsn=`ON`, PstCd=`P7G 2L0` | BldgNb=`9032`, StrtNm=`Ashgrove Avenue`, TwnLctnNm=`Thunder Bay North`, CtrySubDvsn=`ON`, PstCd=`P7G 2L0` | refresh | **keep** | live moves Thunder Bay North to TwnLctnNm; gold has TwnNm: 4/5 correct vs 5/5; BL-01 |
| demo-r0031 | 66.7% (4/6) | BldgNb=`9-13-3`, TwnLctnNm=`OOITAI`, TwnNm=`OGOORI SHI`, CtrySubDvsn=`FUKUOKA KEN`, PstCd=`838-0142` | BldgNb=`9-13-3`, StrtNm=`OOITAI`, TwnNm=`OGOORI SHI`, CtrySubDvsn=`FUKUOKA KEN`, PstCd=`838-0142` | refresh | **keep** | live labels OOITAI StrtNm; gold has TwnLctnNm: 4/5 correct vs 5/5; BL-01 |
| demo-r0053 | 75% (3/4) | PstBx=`PO BOX 7050`, PstCd=`F28 X394`, TwnNm=`WESTPORT` | PstBx=`PO BOX 7050`, TwnNm=`WESTPORT`, PstCd=`F28 X394`, CtrySubDvsn=`F28` | refresh | **keep** | live adds CtrySubDvsn=F28, the Eircode routing key, not a subdivision: 2/4 correct vs 2/3; BL-01 |
| demo-r0469 | 60% (3/5) | BldgNm=`Heron Point`, BldgNb=`51`, StrtNm=`Kestrel Close`, TwnLctnNm=`Eardiston` | BldgNm=`Heron Point`, BldgNb=`51`, StrtNm=`Kestrel Close`, TwnNm=`Eardiston` | refresh | **refresh** | live labels Eardiston TwnNm as the gold does (recorded said TwnLctnNm); v2 re-recorded |
| hw-mt-option-f-name | 60% (3/5) | StrtNm=`MUSTERWEG`, BldgNb=`4`, Flr=`2`, PstCd=`3`, TwnNm=`BERLIN` | StrtNm=`MUSTERWEG`, BldgNb=`4`, TwnNm=`BERLIN` | keep | **refresh** | recorded labels Flr=2 and PstCd=3 bind to MT101 option F line codes (masked, never values); live drops them; v2 re-recorded |

The rule column is the runner's location rule (P-LLM-1 holds and at least as many labels located once). The decision is the reviewed one: a refresh needs the live answer to be better or equal against the synthetic gold (data/demo/gold.jsonl) for demo-* cases, or for the hand-written case, against the masking rule. Refreshed cases were re-recorded with `npm run llm:record -w packages/llm -- run v2 <ids>` (3 calls, $0.000355); the CI eval layers fixtures/v2 over v1 and passes (llm-assisted exact 48.0% -> 48.1%, invented 0).

## Per case

| Case | Source | Outcome | Located | Not located | Ambiguous | Invented | Agreement | Tokens in/out | Cost | Latency |
|---|---|---|---|---|---|---|---|---|---|---|
| demo-r0002 | v1-recording | ok | 5 | 0 | 0 | 0 | 100% (5/5) | 777/115 | $0.000135 | 2010 ms |
| demo-r0004 | v1-recording | ok | 5 | 0 | 0 | 0 | 100% (5/5) | 808/121 | $0.000141 | 1267 ms |
| demo-r0005 | v1-recording | ok | 4 | 0 | 0 | 0 | 75% (3/4) | 776/94 | $0.000125 | 1011 ms |
| demo-r0006 | v1-recording | ok | 7 | 0 | 0 | 0 | 100% (7/7) | 808/176 | $0.000169 | 1496 ms |
| demo-r0007 | v1-recording | ok | 3 | 0 | 0 | 0 | 100% (3/3) | 800/83 | $0.000121 | 973 ms |
| demo-r0008 | v1-recording | ok | 5 | 0 | 0 | 0 | 100% (5/5) | 813/127 | $0.000145 | 1054 ms |
| demo-r0009 | v1-recording | ok | 3 | 0 | 0 | 0 | 100% (3/3) | 768/71 | $0.000112 | 909 ms |
| demo-r0013 | v1-recording | ok | 4 | 0 | 0 | 0 | 100% (4/4) | 810/102 | $0.000132 | 1060 ms |
| demo-r0014 | v1-recording | ok | 4 | 0 | 0 | 0 | 100% (4/4) | 799/94 | $0.000127 | 1042 ms |
| demo-r0015 | v1-recording | ok | 4 | 0 | 0 | 0 | 100% (4/4) | 777/92 | $0.000124 | 1017 ms |
| demo-r0016 | v1-recording | ok | 4 | 0 | 0 | 0 | 100% (4/4) | 800/96 | $0.000128 | 1080 ms |
| demo-r0017 | v1-recording | ok | 4 | 0 | 0 | 0 | 100% (4/4) | 806/92 | $0.000127 | 1063 ms |
| demo-r0018 | v1-recording | ok | 4 | 0 | 0 | 0 | 100% (4/4) | 808/104 | $0.000133 | 1244 ms |
| demo-r0019 | v1-recording | ok | 4 | 0 | 0 | 0 | 100% (4/4) | 800/90 | $0.000125 | 1516 ms |
| demo-r0020 | v1-recording | ok | 4 | 0 | 0 | 0 | 100% (4/4) | 795/89 | $0.000124 | 980 ms |
| demo-r0021 | v1-recording | ok | 4 | 0 | 0 | 0 | 100% (4/4) | 772/90 | $0.000122 | 1029 ms |
| demo-r0022 | v1-recording | ok | 3 | 0 | 0 | 0 | 100% (3/3) | 795/75 | $0.000117 | 966 ms |
| demo-r0023 | v1-recording | ok | 4 | 0 | 0 | 0 | 100% (4/4) | 800/96 | $0.000128 | 1956 ms |
| demo-r0024 | v1-recording | ok | 5 | 0 | 0 | 0 | 100% (5/5) | 779/113 | $0.000134 | 1580 ms |
| demo-r0025 | v1-recording | ok | 5 | 0 | 0 | 0 | 100% (5/5) | 794/118 | $0.000138 | 1564 ms |
| demo-r0026 | v1-recording | ok | 3 | 0 | 0 | 0 | 100% (3/3) | 796/76 | $0.000118 | 971 ms |
| demo-r0027 | v1-recording | ok | 3 | 0 | 1 | 0 | 100% (4/4) | 812/95 | $0.000129 | 1109 ms |
| demo-r0028 | v1-recording | ok | 5 | 0 | 0 | 0 | 100% (5/5) | 796/112 | $0.000136 | 1230 ms |
| demo-r0029 | v1-recording | ok | 5 | 0 | 0 | 0 | 66.7% (4/6) | 811/129 | $0.000146 | 1230 ms |
| demo-r0030 | v1-recording | ok | 5 | 0 | 0 | 0 | 100% (5/5) | 780/121 | $0.000138 | 1068 ms |
| demo-r0031 | v1-recording | ok | 5 | 0 | 0 | 0 | 66.7% (4/6) | 810/129 | $0.000146 | 1250 ms |
| demo-r0034 | v1-recording | ok | 5 | 0 | 0 | 0 | 100% (5/5) | 820/121 | $0.000142 | 1188 ms |
| demo-r0036 | v1-recording | ok | 6 | 0 | 0 | 0 | 100% (6/6) | 793/145 | $0.000152 | 1602 ms |
| demo-r0037 | v1-recording | ok | 5 | 0 | 0 | 0 | 100% (5/5) | 818/125 | $0.000144 | 1383 ms |
| demo-r0038 | v1-recording | ok | 5 | 0 | 0 | 0 | 100% (5/5) | 810/126 | $0.000144 | 1079 ms |
| demo-r0041 | v1-recording | ok | 4 | 0 | 0 | 0 | 100% (4/4) | 778/96 | $0.000126 | 991 ms |
| demo-r0043 | v1-recording | ok | 4 | 0 | 0 | 0 | 100% (4/4) | 815/107 | $0.000135 | 1056 ms |
| demo-r0046 | v1-recording | ok | 3 | 0 | 0 | 0 | 100% (3/3) | 795/74 | $0.000116 | 1094 ms |
| demo-r0048 | v1-recording | ok | 4 | 0 | 0 | 0 | 100% (4/4) | 808/104 | $0.000133 | 1217 ms |
| demo-r0049 | v1-recording | ok | 4 | 0 | 0 | 0 | 100% (4/4) | 777/95 | $0.000125 | 976 ms |
| demo-r0050 | v1-recording | ok | 4 | 0 | 0 | 0 | 100% (4/4) | 800/92 | $0.000126 | 1035 ms |
| demo-r0051 | v1-recording | ok | 3 | 0 | 0 | 0 | 100% (3/3) | 769/70 | $0.000112 | 1206 ms |
| demo-r0053 | v1-recording | ok | 4 | 0 | 0 | 0 | 75% (3/4) | 801/100 | $0.000130 | 1168 ms |
| demo-r0058 | v1-recording | ok | 5 | 0 | 0 | 0 | 100% (5/5) | 804/124 | $0.000142 | 1157 ms |
| demo-r0059 | v1-recording | ok | 5 | 0 | 0 | 0 | 100% (5/5) | 801/121 | $0.000141 | 1205 ms |
| demo-r0071 | v1-recording | ok | 4 | 0 | 0 | 0 | 100% (4/4) | 774/92 | $0.000123 | 1262 ms |
| demo-r0072 | v1-recording | ok | 3 | 0 | 0 | 0 | 100% (3/3) | 790/71 | $0.000115 | 916 ms |
| demo-r0093 | v1-recording | ok | 4 | 0 | 0 | 0 | 100% (4/4) | 798/98 | $0.000129 | 991 ms |
| demo-r0100 | v1-recording | ok | 6 | 0 | 0 | 0 | 100% (6/6) | 781/132 | $0.000144 | 1237 ms |
| demo-r0123 | v1-recording | ok | 4 | 0 | 0 | 0 | 100% (4/4) | 775/96 | $0.000125 | 1256 ms |
| demo-r0469 | v1-recording | ok | 4 | 0 | 0 | 0 | 60% (3/5) | 776/95 | $0.000125 | 1438 ms |
| hw-abbreviation | v1-recording | ok | 4 | 0 | 0 | 0 | 100% (4/4) | 801/90 | $0.000125 | 1152 ms |
| hw-injection | v1-recording | ok | 4 | 0 | 0 | 0 | 100% (4/4) | 826/105 | $0.000135 | 1190 ms |
| hw-mt-option-f-name | v1-recording | ok | 3 | 0 | 0 | 0 | 60% (3/5) | 797/74 | $0.000117 | 944 ms |
| hw-repeated-token | v1-recording | ok | 3 | 0 | 1 | 0 | 100% (4/4) | 798/91 | $0.000125 | 1015 ms |
| c-0002 | hand-labelled | ok | 6 | 0 | 1 | 0 | n/a | 789/161 | $0.000159 | 1401 ms |
| c-0003 | hand-labelled | ok | 6 | 0 | 0 | 0 | n/a | 824/148 | $0.000156 | 1221 ms |
| c-0004 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 813/126 | $0.000144 | 1134 ms |
| c-0005 | hand-labelled | ok | 6 | 0 | 0 | 0 | n/a | 791/146 | $0.000152 | 1717 ms |
| c-0007 | hand-labelled | ok | 7 | 0 | 0 | 0 | n/a | 822/166 | $0.000165 | 1530 ms |
| c-0008 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 811/123 | $0.000143 | 1073 ms |
| c-0009 | hand-labelled | ok | 8 | 0 | 0 | 0 | n/a | 793/183 | $0.000171 | 1285 ms |
| c-0010 | hand-labelled | ok | 6 | 0 | 0 | 0 | n/a | 826/143 | $0.000154 | 1183 ms |
| c-0014 | hand-labelled | ok | 7 | 0 | 0 | 0 | n/a | 817/162 | $0.000163 | 1545 ms |
| c-0015 | hand-labelled | ok | 6 | 0 | 0 | 0 | n/a | 789/146 | $0.000152 | 1337 ms |
| c-0016 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 803/119 | $0.000140 | 1240 ms |
| c-0017 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 822/135 | $0.000150 | 1186 ms |
| c-0018 | hand-labelled | ok | 6 | 0 | 0 | 0 | n/a | 795/145 | $0.000152 | 1152 ms |
| c-0020 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 816/119 | $0.000141 | 1067 ms |
| c-0021 | hand-labelled | ok | 7 | 0 | 0 | 0 | n/a | 818/163 | $0.000163 | 1190 ms |
| c-0022 | hand-labelled | ok | 6 | 0 | 0 | 0 | n/a | 788/145 | $0.000151 | 1160 ms |
| c-0023 | hand-labelled | ok | 4 | 0 | 1 | 0 | n/a | 802/118 | $0.000139 | 1136 ms |
| c-0024 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 821/134 | $0.000149 | 1182 ms |
| c-0025 | hand-labelled | ok | 6 | 0 | 0 | 0 | n/a | 795/145 | $0.000152 | 1207 ms |
| c-0027 | hand-labelled | ok | 3 | 0 | 2 | 0 | n/a | 798/115 | $0.000137 | 1163 ms |
| c-0028 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 777/92 | $0.000124 | 1037 ms |
| c-0029 | hand-labelled | ok | 6 | 0 | 0 | 0 | n/a | 815/139 | $0.000151 | 1262 ms |
| c-0030 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 802/119 | $0.000140 | 1264 ms |
| c-0031 | hand-labelled | ok | 7 | 0 | 0 | 0 | n/a | 818/165 | $0.000164 | 1333 ms |
| c-0032 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 797/92 | $0.000126 | 1341 ms |
| c-0033 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 793/119 | $0.000139 | 1200 ms |
| c-0034 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 801/118 | $0.000139 | 1245 ms |
| c-0035 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 778/115 | $0.000135 | 1147 ms |
| c-0036 | hand-labelled | ok | 6 | 0 | 0 | 0 | n/a | 813/137 | $0.000150 | 1198 ms |
| c-0037 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 801/118 | $0.000139 | 1211 ms |
| c-0038 | hand-labelled | ok | 7 | 0 | 0 | 0 | n/a | 817/164 | $0.000164 | 1363 ms |
| c-0039 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 798/93 | $0.000126 | 1099 ms |
| c-0040 | hand-labelled | ok | 5 | 0 | 1 | 0 | n/a | 788/135 | $0.000146 | 1095 ms |
| c-0041 | hand-labelled | ok | 4 | 0 | 1 | 0 | n/a | 777/101 | $0.000128 | 1157 ms |
| c-0042 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 779/114 | $0.000135 | 1067 ms |
| c-0045 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 771/89 | $0.000122 | 992 ms |
| c-0046 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 780/94 | $0.000125 | 1015 ms |
| c-0047 | hand-labelled | ok | 6 | 0 | 0 | 0 | n/a | 788/135 | $0.000146 | 1091 ms |
| c-0048 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 778/89 | $0.000122 | 986 ms |
| c-0049 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 778/113 | $0.000134 | 1037 ms |
| c-0052 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 771/89 | $0.000122 | 1010 ms |
| c-0053 | hand-labelled | ok | 7 | 0 | 0 | 0 | n/a | 801/167 | $0.000164 | 1226 ms |
| c-0054 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 820/129 | $0.000147 | 1219 ms |
| c-0055 | hand-labelled | ok | 6 | 0 | 0 | 0 | n/a | 788/145 | $0.000151 | 1156 ms |
| c-0057 | hand-labelled | ok | 7 | 0 | 0 | 0 | n/a | 819/165 | $0.000164 | 1351 ms |
| c-0058 | hand-labelled | ok | 3 | 0 | 0 | 0 | n/a | 796/77 | $0.000118 | 1111 ms |
| c-0059 | hand-labelled | ok | 7 | 0 | 0 | 0 | n/a | 812/164 | $0.000163 | 1341 ms |
| c-0060 | hand-labelled | ok | 7 | 0 | 0 | 0 | n/a | 799/167 | $0.000163 | 1508 ms |
| c-0061 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 811/120 | $0.000141 | 1193 ms |
| c-0062 | hand-labelled | ok | 6 | 0 | 0 | 0 | n/a | 794/149 | $0.000154 | 1177 ms |
| c-0064 | hand-labelled | ok | 7 | 0 | 0 | 0 | n/a | 821/167 | $0.000166 | 1284 ms |
| c-0065 | hand-labelled | ok | 3 | 0 | 0 | 0 | n/a | 793/75 | $0.000117 | 1095 ms |
| c-0066 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 813/123 | $0.000143 | 1105 ms |
| c-0067 | hand-labelled | ok | 3 | 0 | 0 | 0 | n/a | 802/79 | $0.000120 | 962 ms |
| c-0068 | hand-labelled | ok | 3 | 0 | 0 | 0 | n/a | 779/82 | $0.000119 | 1222 ms |
| c-0069 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 804/102 | $0.000131 | 1046 ms |
| c-0070 | hand-labelled | ok | 6 | 0 | 0 | 0 | n/a | 824/147 | $0.000156 | 1113 ms |
| c-0071 | hand-labelled | ok | 3 | 0 | 0 | 0 | n/a | 794/74 | $0.000116 | 1134 ms |
| c-0072 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 803/102 | $0.000131 | 1116 ms |
| c-0073 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 814/126 | $0.000144 | 1067 ms |
| c-0074 | hand-labelled | ok | 3 | 0 | 0 | 0 | n/a | 804/79 | $0.000120 | 1272 ms |
| c-0075 | hand-labelled | ok | 3 | 0 | 0 | 0 | n/a | 778/79 | $0.000117 | 1419 ms |
| c-0076 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 805/103 | $0.000132 | 1077 ms |
| c-0077 | hand-labelled | ok | 6 | 0 | 0 | 0 | n/a | 823/146 | $0.000155 | 1279 ms |
| c-0078 | hand-labelled | ok | 3 | 0 | 0 | 0 | n/a | 796/74 | $0.000117 | 1303 ms |
| c-0081 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 797/116 | $0.000138 | 1073 ms |
| c-0083 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 804/94 | $0.000127 | 1493 ms |
| c-0084 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 792/91 | $0.000125 | 976 ms |
| c-0088 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 785/123 | $0.000140 | 1643 ms |
| c-0090 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 805/95 | $0.000128 | 1003 ms |
| c-0091 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 791/90 | $0.000124 | 998 ms |
| c-0092 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 773/91 | $0.000123 | 1111 ms |
| c-0093 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 793/87 | $0.000123 | 1028 ms |
| c-0098 | hand-labelled | ok | 3 | 0 | 2 | 0 | n/a | 778/116 | $0.000136 | 1333 ms |
| c-0099 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 777/91 | $0.000123 | 1521 ms |
| c-0100 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 773/91 | $0.000123 | 1016 ms |
| c-0101 | hand-labelled | ok | 3 | 0 | 1 | 0 | n/a | 795/89 | $0.000124 | 1183 ms |
| c-0105 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 794/91 | $0.000125 | 1397 ms |
| c-0106 | hand-labelled | ok | 6 | 0 | 0 | 0 | n/a | 792/139 | $0.000149 | 1716 ms |
| c-0107 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 802/94 | $0.000127 | 1145 ms |
| c-0108 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 806/118 | $0.000140 | 1205 ms |
| c-0109 | hand-labelled | ok | 3 | 0 | 0 | 0 | n/a | 775/70 | $0.000113 | 1543 ms |
| c-0110 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 792/94 | $0.000126 | 1182 ms |
| c-0111 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 796/92 | $0.000126 | 1430 ms |
| c-0112 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 794/91 | $0.000125 | 1183 ms |
| c-0113 | hand-labelled | ok | 6 | 0 | 0 | 0 | n/a | 792/139 | $0.000149 | 1122 ms |
| c-0114 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 801/93 | $0.000127 | 1749 ms |
| c-0115 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 805/117 | $0.000139 | 1183 ms |
| c-0116 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 777/96 | $0.000126 | 1297 ms |
| c-0117 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 791/93 | $0.000126 | 1126 ms |
| c-0119 | hand-labelled | ok | 6 | 0 | 0 | 0 | n/a | 780/133 | $0.000144 | 1788 ms |
| c-0120 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 794/112 | $0.000135 | 1877 ms |
| c-0122 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 791/93 | $0.000126 | 1389 ms |
| c-0124 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 799/116 | $0.000138 | 1704 ms |
| c-0127 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 797/115 | $0.000137 | 1112 ms |
| c-0129 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 791/93 | $0.000126 | 1002 ms |
| c-0132 | hand-labelled | ok | 3 | 0 | 1 | 0 | n/a | 792/89 | $0.000124 | 993 ms |
| c-0133 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 771/90 | $0.000122 | 1442 ms |
| c-0136 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 800/98 | $0.000129 | 1310 ms |
| c-0139 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 793/90 | $0.000124 | 1103 ms |
| c-0140 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 771/90 | $0.000122 | 1301 ms |
| c-0143 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 797/95 | $0.000127 | 1057 ms |
| c-0144 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 801/95 | $0.000128 | 982 ms |
| c-0145 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 797/94 | $0.000127 | 1038 ms |
| c-0146 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 773/91 | $0.000123 | 1466 ms |
| c-0147 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 803/94 | $0.000127 | 1046 ms |
| c-0148 | hand-labelled | ok | 3 | 0 | 0 | 0 | n/a | 792/71 | $0.000115 | 1225 ms |
| c-0149 | hand-labelled | ok | 3 | 0 | 1 | 0 | n/a | 795/90 | $0.000124 | 1021 ms |
| c-0150 | hand-labelled | ok | 6 | 0 | 0 | 0 | n/a | 807/142 | $0.000152 | 1186 ms |
| c-0151 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 806/100 | $0.000131 | 1689 ms |
| c-0152 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 796/93 | $0.000126 | 1316 ms |
| c-0153 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 774/92 | $0.000123 | 1008 ms |
| c-0154 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 801/92 | $0.000126 | 1257 ms |
| c-0155 | hand-labelled | ok | 3 | 0 | 0 | 0 | n/a | 794/73 | $0.000116 | 948 ms |
| c-0156 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 796/91 | $0.000125 | 2933 ms |
| c-0157 | hand-labelled | ok | 5 | 0 | 1 | 0 | n/a | 800/123 | $0.000141 | 1669 ms |
| c-0158 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 796/93 | $0.000126 | 1493 ms |
| c-0159 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 797/92 | $0.000126 | 1351 ms |
| c-0160 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 781/118 | $0.000137 | 1042 ms |
| c-0161 | hand-labelled | ok | 3 | 0 | 0 | 0 | n/a | 794/72 | $0.000115 | 1005 ms |
| c-0162 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 799/94 | $0.000127 | 1170 ms |
| c-0163 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 809/116 | $0.000139 | 1025 ms |
| c-0164 | hand-labelled | ok | 6 | 0 | 0 | 0 | n/a | 800/123 | $0.000141 | 1104 ms |
| c-0165 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 794/91 | $0.000125 | 1001 ms |
| c-0166 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 798/93 | $0.000126 | 1103 ms |
| c-0167 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 782/119 | $0.000138 | 1265 ms |
| c-0168 | hand-labelled | ok | 3 | 0 | 0 | 0 | n/a | 794/72 | $0.000115 | 957 ms |
| c-0169 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 798/93 | $0.000126 | 995 ms |
| c-0171 | hand-labelled | ok | 4 | 0 | 1 | 0 | n/a | 795/113 | $0.000136 | 1166 ms |
| c-0172 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 793/89 | $0.000124 | 1073 ms |
| c-0173 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 796/90 | $0.000125 | 1000 ms |
| c-0175 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 794/90 | $0.000124 | 1446 ms |
| c-0176 | hand-labelled | ok | 6 | 0 | 0 | 0 | n/a | 814/136 | $0.000149 | 1811 ms |
| c-0178 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 796/114 | $0.000137 | 1465 ms |
| c-0179 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 775/113 | $0.000134 | 1054 ms |
| c-0180 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 797/91 | $0.000125 | 1022 ms |
| c-0182 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 794/90 | $0.000124 | 1104 ms |
| c-0183 | hand-labelled | ok | 6 | 0 | 0 | 0 | n/a | 801/130 | $0.000145 | 1321 ms |
| c-0184 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 797/117 | $0.000138 | 1785 ms |
| c-0185 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 795/96 | $0.000127 | 1315 ms |
| c-0186 | hand-labelled | ok | 6 | 0 | 0 | 0 | n/a | 799/128 | $0.000144 | 1248 ms |
| c-0187 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 796/116 | $0.000138 | 1168 ms |
| c-0188 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 795/96 | $0.000127 | 1521 ms |
| c-0189 | hand-labelled | ok | 6 | 0 | 0 | 0 | n/a | 803/133 | $0.000147 | 1437 ms |
| c-0190 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 774/113 | $0.000134 | 1156 ms |
| c-0191 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 797/115 | $0.000137 | 1279 ms |
| c-0192 | hand-labelled | ok | 6 | 0 | 0 | 0 | n/a | 804/134 | $0.000147 | 1341 ms |
| c-0193 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 774/113 | $0.000134 | 1042 ms |
| c-0194 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 796/114 | $0.000137 | 1220 ms |
| c-0195 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 802/92 | $0.000126 | 1076 ms |
| c-0196 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 792/89 | $0.000124 | 1227 ms |
| c-0197 | hand-labelled | ok | 3 | 0 | 0 | 0 | n/a | 794/70 | $0.000114 | 1170 ms |
| c-0198 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 803/93 | $0.000127 | 1084 ms |
| c-0199 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 776/115 | $0.000135 | 1126 ms |
| c-0200 | hand-labelled | ok | 3 | 0 | 0 | 0 | n/a | 794/70 | $0.000114 | 2359 ms |
| c-0201 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 799/105 | $0.000132 | 1174 ms |
| c-0202 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 794/90 | $0.000124 | 1087 ms |
| c-0203 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 772/90 | $0.000122 | 1071 ms |
| c-0204 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 801/95 | $0.000128 | 1414 ms |
| c-0205 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 792/88 | $0.000123 | 1391 ms |
| c-0206 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 771/89 | $0.000122 | 975 ms |
| c-0207 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 800/94 | $0.000127 | 1462 ms |
| c-0208 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 802/112 | $0.000136 | 1027 ms |
| c-0209 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 772/90 | $0.000122 | 984 ms |
| c-0210 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 801/95 | $0.000128 | 1424 ms |
| c-0211 | hand-labelled | ok | 5 | 0 | 0 | 0 | n/a | 802/112 | $0.000136 | 1067 ms |
| c-0212 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 771/89 | $0.000122 | 1017 ms |
| c-0213 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 799/94 | $0.000127 | 1089 ms |
| c-0214 | hand-labelled | ok | 4 | 0 | 0 | 0 | n/a | 795/92 | $0.000126 | 1109 ms |
| c-0215 | hand-labelled | not_sent | 0 | 0 | 0 | 0 | n/a | 0/0 | $0.000000 | n/a |
| c-0216 | hand-labelled | not_sent | 0 | 0 | 0 | 0 | n/a | 0/0 | $0.000000 | n/a |
| c-0217 | hand-labelled | not_sent | 0 | 0 | 0 | 0 | n/a | 0/0 | $0.000000 | n/a |
| c-0218 | hand-labelled | not_sent | 0 | 0 | 0 | 0 | n/a | 0/0 | $0.000000 | n/a |
