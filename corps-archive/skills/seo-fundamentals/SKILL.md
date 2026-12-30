---
name: seo-fundamentals
description: "SEO fundamentals, E-E-A-T, Core Web Vitals, and 2025 Google algorithm updates"
metadata:
  source: "prompts.chat/seo-fundamentals"
  source_id: "cmjwy7n0i0001ld04pil4rr37"
  imported_at: "2026-12-19"
  license: "见 https://prompts.chat/prompts/seo-fundamentals（社区投稿，导入前请自行确认可用性）"
---
> 本技能由 `corps/plugin/scripts/import_prompts_chat.cjs` 从 prompts.chat 导入，只带 Markdown。
> 原包的脚本一律没有带进来（见 `_excluded.json`）：军团技能库只放「告诉员工怎么想」的内容，
> 不放「让员工跑一段代码」的内容。正文里如果提到 `scripts/xxx.py`，那是原作者的用法，
> 在本军团里**不可用**——按正文的规则与判断口径人工执行，不要试图运行它。

# SEO Fundamentals (2025)

## Core Framework: E-E-A-T

```
Experience     â First-hand experience, real stories
Expertise      â Credentials, certifications, knowledge
Authoritativeness â Backlinks, media mentions, recognition
Trustworthiness  â HTTPS, contact info, transparency, reviews
```

## 2025 Algorithm Updates

| Update | Impact | Focus |
|--------|--------|-------|
| March 2025 Core | 63% SERP fluctuation | Content quality |
| June 2025 Core | E-E-A-T emphasis | Authority signals |
| Helpful Content | AI content penalties | People-first content |

## Core Web Vitals Targets

| Metric | Target | Measurement |
|--------|--------|-------------|
| **LCP** | < 2.5s | Largest Contentful Paint |
| **INP** | < 200ms | Interaction to Next Paint |
| **CLS** | < 0.1 | Cumulative Layout Shift |

## Technical SEO Checklist

```
Site Structure:
â XML sitemap submitted
â robots.txt configured
â Canonical tags correct
â Hreflang tags (multilingual)
â 301 redirects proper
â No 404 errors

Performance:
â Images optimized (WebP)
â Lazy loading
â Minification (CSS/JS/HTML)
â GZIP/Brotli compression
â Browser caching
â CDN active

Mobile:
â Responsive design
â Mobile-friendly test passed
â Touch targets 48x48px min
â Font size 16px min
â Viewport meta correct

Structured Data:
â Article schema
â Organization schema
â Person/Author schema
â FAQPage schema
â Breadcrumb schema
â Review/Rating schema
```

## AI Content Guidelines

```
â Don't:
- Publish purely AI-generated content
- Skip fact-checking
- Create duplicate content
- Keyword stuffing

â Do:
- AI draft + human edit
- Add original insights
- Expert review
- E-E-A-T principles
- Plagiarism check
```

## Content Format for SEO Success

```
Title: Question-based or keyword-rich
âââ Meta description (150-160 chars)
âââ H1: Main keyword
âââ H2: Related topics
â   âââ H3: Subtopics
â   âââ Bullet points/lists
âââ FAQ section (with FAQPage schema)
âââ Internal links to related content
âââ External links to authoritative sources

Elements:
â Author bio with credentials
â "Last updated" date
â Original statistics/data
â Citations and references
â Summary/TL;DR box
â Visual content (images, charts)
â Social share buttons
```

## Quick Reference

```javascript
// Essential meta tags
<meta name="description" content="...">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="canonical" href="https://example.com/page">

// Open Graph for social
<meta property="og:title" content="...">
<meta property="og:description" content="...">
<meta property="og:image" content="...">

// Schema markup example
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "Article",
  "headline": "...",
  "author": { "@type": "Person", "name": "..." },
  "datePublished": "2025-12-30",
  "dateModified": "2025-12-30"
}
</script>
```

## SEO Tools (2025)

| Tool | Purpose |
|------|---------|
| Google Search Console | Performance, indexing |
| PageSpeed Insights | Core Web Vitals |
| Lighthouse | Technical audit |
| Semrush/Ahrefs | Keywords, backlinks |
| Surfer SEO | Content optimization |

---

**Last Updated:** 2025-12-30
