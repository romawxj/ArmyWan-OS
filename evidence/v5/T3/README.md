{
  "schema": "armywan.v5.t3.evidence-index.v1",
  "order_id": "T3-2027-01-budget",
  "task_board_ref": "task-13",
  "type": "T3 non-content complex task — budget_model",
  "title": "ArmyWan v5 AI 短视频月度预算测算（30 条/月，15 s 竖屏）",
  "generated_at_local": "2027-01-01 13:42:16+08:00",
  "status": "ready_for_founder_review",
  "founder_acceptance": "PENDING",
  "founder_acceptance_path": "evidence/v5/T3/founder-acceptance.json",
  "cost_status": "未确认",
  "verification": {
    "pass": true,
    "checks_total": 1525,
    "checks_passed": 1525,
    "generated_at_utc": "2027-01-01T05:42:00Z",
    "command": "node deliverables/v5/T3/model/verify.mjs --out evidence/v5/T3/verification-output.json",
    "categories": [
      {
        "name": "files",
        "checks": 29,
        "failed": 0
      },
      {
        "name": "sources",
        "checks": 100,
        "failed": 0
      },
      {
        "name": "facts",
        "checks": 444,
        "failed": 0
      },
      {
        "name": "assumptions",
        "checks": 129,
        "failed": 0
      },
      {
        "name": "unit_costs",
        "checks": 75,
        "failed": 0
      },
      {
        "name": "monthly",
        "checks": 168,
        "failed": 0
      },
      {
        "name": "runway",
        "checks": 21,
        "failed": 0
      },
      {
        "name": "retake_sensitivity",
        "checks": 87,
        "failed": 0
      },
      {
        "name": "resolution_sensitivity",
        "checks": 26,
        "failed": 0
      },
      {
        "name": "cap",
        "checks": 63,
        "failed": 0
      },
      {
        "name": "key_figures",
        "checks": 70,
        "failed": 0
      },
      {
        "name": "spec",
        "checks": 11,
        "failed": 0
      },
      {
        "name": "monte_carlo",
        "checks": 72,
        "failed": 0
      },
      {
        "name": "csv",
        "checks": 2,
        "failed": 0
      },
      {
        "name": "claims",
        "checks": 161,
        "failed": 0
      },
      {
        "name": "report_anchors",
        "checks": 38,
        "failed": 0
      },
      {
        "name": "evidence",
        "checks": 29,
        "failed": 0
      }
    ],
    "summary": {
      "sources": 8,
      "facts": 42,
      "rules": 5,
      "assumptions": 22,
      "claims": 30,
      "claims_referenced": 30,
      "report_anchors": 35,
      "monte_carlo_trials": 10000
    },
    "note": "该输出由独立验证器 verify.mjs 生成；此处为摘要，完整明细见 verification-output.json。"
  },
  "citation_coverage": {
    "claims_total": 30,
    "claims_referenced_in_report": 30,
    "missing_in_report": 0,
    "unknown_markers_in_report": 0,
    "coverage_pct": 100,
    "source_citations_in_claims": 23,
    "hypothesis_citations_in_claims": 25,
    "calc_citations_in_claims": 65,
    "sources_cited": 8,
    "sources_total": 8,
    "report_markers_total": 51,
    "method": "model/verify.mjs 的 claims 检查：每条 claim 的 evidence 必须解析到 sources.json（S→source_index）、assumptions.json（H→值存在）或 outputs/budget.json / monte-carlo.json 的 calc 指针；每条 claim 必须出现在 report.md；8/8 来源至少被 1 条 claim 引用。",
    "note": "覆盖率 100% 指『报告结论句 100% 带来源/假设/计算证据』；外部 8 个页面的事实有 quote+regex；假设均标 hypothesis，未把未核实当事实。"
  },
  "sources": {
    "count": 8,
    "fetched_date_utc": "2027-01-01",
    "manifest": "deliverables/v5/T3/model/sources.json",
    "evidence_manifest": "evidence/v5/T3/sources-manifest.json",
    "snapshots_dir": "evidence/v5/T3/sources/",
    "hashes_note": "每个来源的 SHA-256 在 sources.json 与 artifacts[] 中；verify.mjs 会重新计算 HTML 哈希并重抽价格 quote。"
  },
  "rework_count": 3,
  "human_wait": "0（全程未向创始人提问或等待回复；创始人验收 PENDING 不计入交付耗时）",
  "total_artifacts": 42,
  "artifacts": [
    {
      "path": "deliverables/v5/T3/report.md",
      "role": "主报告（结论 + 限定 + 复现说明）",
      "bytes": 20523,
      "sha256": "256fdbfaaaa52061c8c0eff7f6f2becf0ecbb3ae7bb5d3b4651bbc91fc4381c0"
    },
    {
      "path": "deliverables/v5/T3/README.md",
      "role": "交付入口 / 快速复算",
      "bytes": 6543,
      "sha256": "e5e032f941dd230cc271f9fb3df6ea0eb1ff9187d61a034fedc2a7780e1dd923"
    },
    {
      "path": "deliverables/v5/T3/model/calculate.mjs",
      "role": "预算模型生成器（确定性）",
      "bytes": 28977,
      "sha256": "6622acdab0837fcebbff4eba48d7009b90c45626f9d86a1808f22f41c671c738"
    },
    {
      "path": "deliverables/v5/T3/model/verify.mjs",
      "role": "独立验证器（不 import calculate）",
      "bytes": 53298,
      "sha256": "7a12ce98f6fb5445158af4e1ea15f57db27e38b17ec766b75d7479e65a7c03bd"
    },
    {
      "path": "deliverables/v5/T3/model/test.mjs",
      "role": "node:test 测试（23 条）",
      "bytes": 20397,
      "sha256": "592592e0f470f805edb92bd6bbe4bbdbf4d9cf290fa6aff90c9c04c89070be48"
    },
    {
      "path": "deliverables/v5/T3/model/sources.json",
      "role": "8 个来源元数据：URL、抓取时间、哈希、标题",
      "bytes": 11316,
      "sha256": "846f2326e0371182765c0af8eb1e280c2f6f914ab39637a39a6d2e237e6d14d6"
    },
    {
      "path": "deliverables/v5/T3/model/pricing-inputs.json",
      "role": "42 facts + 5 rules，每条含 quote+regex",
      "bytes": 18626,
      "sha256": "d04aa8864b3ace01898b29b63a30986de8fc376cb029a5c5d7daad72b9d8775c"
    },
    {
      "path": "deliverables/v5/T3/model/assumptions.json",
      "role": "22 条假设 H01–H22",
      "bytes": 10542,
      "sha256": "f8c48ed167a4b9365da7e990740e4dad01d7204cbf57a219c9631112d9c53989"
    },
    {
      "path": "deliverables/v5/T3/model/claims.json",
      "role": "30 条 claims（S/H/calc 证据指针）",
      "bytes": 14389,
      "sha256": "06206e8511bbf602cf9c9cd32643b3476ee09a23a50cef94843011570eb02321"
    },
    {
      "path": "deliverables/v5/T3/outputs/budget.json",
      "role": "单条/月度成本、Runway 优化、上限、敏感性、阈值",
      "bytes": 20906,
      "sha256": "666583a25c6e21db788d47f5d3f07d4a6b4c8877a7afbe5c7d391649ba2a6b89"
    },
    {
      "path": "deliverables/v5/T3/outputs/monte-carlo.json",
      "role": "10,000 次蒙特卡洛（seed 20270101）",
      "bytes": 2698,
      "sha256": "f3f05aac7d4cf3eed356e893d528da7f0abc9931975bf1f3c698b07e42d4910a"
    },
    {
      "path": "deliverables/v5/T3/outputs/sensitivity-retake.csv",
      "role": "r 敏感性 CSV",
      "bytes": 1051,
      "sha256": "6065f9af34a805b0c5bcac7510a55d8fd7db263ae21bc9a4c3854169e5a26f99"
    },
    {
      "path": "deliverables/v5/T3/outputs/sensitivity-resolution.csv",
      "role": "分辨率敏感性 CSV",
      "bytes": 344,
      "sha256": "2189a7f77d6cb28b66ea9e7a400cce48d42ea2de0e6f2b493433b0660f4d9871"
    },
    {
      "path": "evidence/v5/T3/order-record.json",
      "role": "订单记录（§8 字段；费用未确认；验收 PENDING）",
      "bytes": 10643,
      "sha256": "3dc5af7e8785516c6b17589fd4cbcc75ddd386ac34954ea2b1de3a880859ea1b"
    },
    {
      "path": "evidence/v5/T3/timeline.json",
      "role": "时间线（含人工等待=0）",
      "bytes": 3702,
      "sha256": "ad8ed6735d289980cd6a61da65d0111326b748a01933a0319cd3e5e2b8b67da9"
    },
    {
      "path": "evidence/v5/T3/founder-acceptance.json",
      "role": "创始人验收记录（PENDING，未签字）",
      "bytes": 1443,
      "sha256": "a258f22b3a94a3b852444da41f4081cf03ac4cde07e58a4ffb77e1f49819f0ac"
    },
    {
      "path": "evidence/v5/T3/verification-output.json",
      "role": "验证器最终输出（机器可读）",
      "bytes": 2355,
      "sha256": "36f33a9ec8b688c0dc5a4cbf3b5dbfe9131c7767eff845066a06934c9553cbdc"
    },
    {
      "path": "evidence/v5/T3/sources-manifest.json",
      "role": "来源清单副本（与 model/sources.json 相同）",
      "bytes": 11316,
      "sha256": "846f2326e0371182765c0af8eb1e280c2f6f914ab39637a39a6d2e237e6d14d6"
    },
    {
      "path": "evidence/v5/T3/source-url-check.txt",
      "role": "8 个 URL 在线/重定向复核（快照抓取后）",
      "bytes": 738,
      "sha256": "f9ba4a422e72b38e87162623adfa0844d3028d8ad03949144312ee1680def2e1"
    },
    {
      "path": "evidence/v5/T3/source-url-check.ps1",
      "role": "在线复核脚本（可重跑）",
      "bytes": 1229,
      "sha256": "69bafe81c7251fc89e0f5c5386de129f3efed49b0edf15002221f4c058b940a3"
    },
    {
      "path": "docs/v5/T3.md",
      "role": "v5 T3 索引页",
      "bytes": 7171,
      "sha256": "e456bab03652c4e19694d4a3fff186235d2f49d87e31fb829639bdb1e5eb6819"
    },
    {
      "path": "deliverables/v5/T3/model/sources/alibaba-model-studio-pricing.html",
      "role": "来源快照（交付包内）",
      "bytes": 554953,
      "sha256": "ded07d6cf3527eb3c9e2b4d882623c10325a0da5e553fca70e300091f47ef7de"
    },
    {
      "path": "deliverables/v5/T3/model/sources/alibaba-model-studio-pricing.txt",
      "role": "来源快照（交付包内）",
      "bytes": 141074,
      "sha256": "959f22a2ceb03ac2ef3e74037b719113eec4321d5cc3065e8cd4e95f00bb4bc8"
    },
    {
      "path": "deliverables/v5/T3/model/sources/capcut-pricing.html",
      "role": "来源快照（交付包内）",
      "bytes": 319979,
      "sha256": "55a5bdadf7308dd720628d250796ac47a13f174ff577a42dc6f618968ee48a7e"
    },
    {
      "path": "deliverables/v5/T3/model/sources/capcut-pricing.txt",
      "role": "来源快照（交付包内）",
      "bytes": 12883,
      "sha256": "422c797f91e7a00b4f5542e6b9faf9831d34370d94b8b03f9dc4db4a025bb6ca"
    },
    {
      "path": "deliverables/v5/T3/model/sources/deepseek-pricing.html",
      "role": "来源快照（交付包内）",
      "bytes": 29632,
      "sha256": "bf037415fd61bc77116e3760cc4dbb2eafbbee28da3f2e9439ddc2a85770e2b5"
    },
    {
      "path": "deliverables/v5/T3/model/sources/deepseek-pricing.txt",
      "role": "来源快照（交付包内）",
      "bytes": 4154,
      "sha256": "807c2ac4cf8525f09f21a49e9fe265b6671263945f3fb85a4236d733d763ae26"
    },
    {
      "path": "deliverables/v5/T3/model/sources/elevenlabs-pricing.html",
      "role": "来源快照（交付包内）",
      "bytes": 691826,
      "sha256": "63551a028f80a47c270104e453c32264e05b8d3d05ef2ae607faad6a2ea101c4"
    },
    {
      "path": "deliverables/v5/T3/model/sources/elevenlabs-pricing.txt",
      "role": "来源快照（交付包内）",
      "bytes": 8896,
      "sha256": "16eccc1220a539bcc0023dd3bd4038d06962caddb32b9d35ac945dcb96769853"
    },
    {
      "path": "deliverables/v5/T3/model/sources/gemini-pricing.html",
      "role": "来源快照（交付包内）",
      "bytes": 232438,
      "sha256": "f0bafc38fe4833ae177d661157d72d37d49aa7ec7ea8ffb3048aacf8c0168c5b"
    },
    {
      "path": "deliverables/v5/T3/model/sources/gemini-pricing.txt",
      "role": "来源快照（交付包内）",
      "bytes": 123722,
      "sha256": "3ce744df6580e7f7ee8c1c58af0edae790990f8c82e88cac124438ef280950de"
    },
    {
      "path": "deliverables/v5/T3/model/sources/heygen-pricing.html",
      "role": "来源快照（交付包内）",
      "bytes": 1015870,
      "sha256": "de2170e7325e185c45c0c4e9d3bc5bbb42e399ff311da8de7e62c70ef14146e9"
    },
    {
      "path": "deliverables/v5/T3/model/sources/heygen-pricing.txt",
      "role": "来源快照（交付包内）",
      "bytes": 21553,
      "sha256": "14b341f85fb0c709ed01395a808f3b5e787e505ff722b14bd03f847f54050857"
    },
    {
      "path": "deliverables/v5/T3/model/sources/runway-pricing.html",
      "role": "来源快照（交付包内）",
      "bytes": 1510550,
      "sha256": "2d6024ec8b2e12a75caaa20874a31aeba43580e58f76ae52253662033dccfc00"
    },
    {
      "path": "deliverables/v5/T3/model/sources/runway-pricing.txt",
      "role": "来源快照（交付包内）",
      "bytes": 9455,
      "sha256": "065dea2c5fc171add7077f43e4de34e5b161f8202cdb113b6fc6b7a709587a9f"
    },
    {
      "path": "deliverables/v5/T3/model/sources/suno-pricing.html",
      "role": "来源快照（交付包内）",
      "bytes": 438717,
      "sha256": "7b73a2100201b529c0ba8ab1462fdbfdc306012a9de419f8e725ac8987d2ecc8"
    },
    {
      "path": "deliverables/v5/T3/model/sources/suno-pricing.txt",
      "role": "来源快照（交付包内）",
      "bytes": 8850,
      "sha256": "fa26d38552ae863f325057a23a59b0dd3d3b18708ee3da06824ee9a441d37c7d"
    },
    {
      "path": "evidence/v5/T3/provenance/build_index.mjs",
      "role": "溯源构建脚本",
      "bytes": 6612,
      "sha256": "d2cce63b4e277e815997f783f513e33a8ac4dc0b203bd6647fdf3c0fb626c29f"
    },
    {
      "path": "evidence/v5/T3/provenance/build_inputs.mjs",
      "role": "溯源构建脚本",
      "bytes": 14129,
      "sha256": "9e55a27abe28ad3c243a7a3c8e2c9f9f520d91e837f59980920e244b08c0890e"
    },
    {
      "path": "evidence/v5/T3/provenance/build_sources.mjs",
      "role": "溯源构建脚本",
      "bytes": 6544,
      "sha256": "6bc18c139f231cfa6f79b7c1a080dd2b83d60c3e6077c31cea3636c8f60de010"
    },
    {
      "path": "evidence/v5/T3/provenance/check_quotes.mjs",
      "role": "溯源构建脚本",
      "bytes": 3634,
      "sha256": "fd6d3833dbaf8e80d5854c180794ae2e5cb50866f95a7ad5c9d329c4b5dcea85"
    },
    {
      "path": "evidence/v5/T3/provenance/inspect.cjs",
      "role": "溯源构建脚本",
      "bytes": 1836,
      "sha256": "5604f0a7487d2852fdef312d05a1f312e0b946dc0107d264c4c72cd6ac794240"
    }
  ],
  "how_to_verify": [
    "cd E:\\ArmyWan",
    "node deliverables/v5/T3/model/calculate.mjs",
    "node deliverables/v5/T3/model/verify.mjs --out evidence/v5/T3/verification-output.json",
    "node --test deliverables/v5/T3/model/test.mjs"
  ],
  "reading_order": [
    "deliverables/v5/T3/report.md",
    "deliverables/v5/T3/README.md",
    "evidence/v5/T3/verification-output.json",
    "evidence/v5/T3/order-record.json",
    "evidence/v5/T3/founder-acceptance.json"
  ],
  "state_notes": [
    "创始人验收 = PENDING：founder-acceptance.json 的 signature/accepted_at 为 null；不得由代理代签。",
    "费用 = 未确认：无真实账单；报告中的预算为公开列表价 + 22 条假设的测算，不是实际花费或已批预算。",
    "8 个引用来源均抓取于 2027-01-01（UTC 时间与哈希见 sources.json）；失败/遮挡的探测未用作引用。",
    "本索引由 evidence/v5/T3/provenance/build_index.mjs 生成；任何人工改动请重新运行验证器。"
  ]
}
