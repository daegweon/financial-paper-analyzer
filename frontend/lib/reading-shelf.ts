// Bibliographic metadata only. Each source is checked against the benchmark
// manifest and article-level licence audit in tests/reading-shelf.test.mjs.
// The Korean questions are original reading prompts, not reported findings.
export const readingTopics = ["전체", "한국 증시", "포트폴리오·위험", "환율·유동성", "자산가격"] as const;
export type ReadingTopic = (typeof readingTopics)[number];

type Reading = {
  topic: Exclude<ReadingTopic, "전체">;
  question: string;
  keywords: string;
  title: string;
  authors: string[];
  year: number;
  publisher: string;
  doi: string;
  url: string;
};

export const readingShelf: readonly Reading[] = [
  {
    topic: "한국 증시",
    question: "어떤 거시지표가 한국 주식의 업종별 변동성을 설명할까?",
    keywords: "국내 증시 거시경제 주택 가격 규모 투자 스타일 변동성 예측 GARCH-MIDAS LASSO",
    title: "Heterogeneous macroeconomic factors’ effects on stocks across sizes, styles, and sectors in the South Korean market",
    authors: ["Chulyoung Cho", "Jinseok Yang", "Beakcheol Jang"],
    year: 2024,
    publisher: "PLOS ONE",
    doi: "10.1371/journal.pone.0300393",
    url: "https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0300393",
  },
  {
    topic: "포트폴리오·위험",
    question: "태국 주식으로 포트폴리오를 짤 때 실현변동성을 쓰면 무엇이 달라질까?",
    keywords: "분산 투자 자산 배분 샤프 비율 위험 조정 수익률 SET50 최적화",
    title: "Optimal Portfolio Construction Using the Realized Volatility Concept: Empirical Evidence from the Stock Exchange of Thailand",
    authors: ["Sanae Rujivan", "Thapakon Khuatongkeaw", "Athinan Sutchada"],
    year: 2025,
    publisher: "Journal of Risk and Financial Management (MDPI)",
    doi: "10.3390/jrfm18050269",
    url: "https://www.mdpi.com/1911-8074/18/5/269",
  },
  {
    topic: "환율·유동성",
    question: "금융위기 전후에 환율과 주가의 장기 관계는 달라질까?",
    keywords: "아세안 ASEAN 외환 주가지수 공적분 비대칭 ARDL",
    title: "Do Financial Crises Matter for Nonlinear Exchange Rate and Stock Market Cointegration? A Heterogeneous Nonlinear Panel Data Model with PMG Approach",
    authors: ["Mosab I. Tabash", "Umaid A. Sheikh", "Ali Matar", "Adel Ahmed", "Dang Khoa Tran"],
    year: 2023,
    publisher: "International Journal of Financial Studies (MDPI)",
    doi: "10.3390/ijfs11010007",
    url: "https://www.mdpi.com/2227-7072/11/1/7",
  },
  {
    topic: "자산가격",
    question: "모멘텀을 더하면 모로코 주식 수익률을 더 잘 설명할까?",
    keywords: "주식시장 팩터 요인 카하트 파마 프렌치 회귀 설명력 수정 결정계수",
    title: "Pricing Ability of Carhart Four-Factor and Fama–French Three-Factor Models: Empirical Evidence from Morocco",
    authors: ["Mimoun Benali", "Karima Lahboub", "Abdelhamid El Bouhadi"],
    year: 2023,
    publisher: "International Journal of Financial Studies (MDPI)",
    doi: "10.3390/ijfs11010020",
    url: "https://www.mdpi.com/2227-7072/11/1/20",
  },
  {
    topic: "한국 증시",
    question: "미국의 소비 지표까지 고려하면 한국 주식 수익률을 더 잘 설명할까?",
    keywords: "국내 증시 외국인 투자자 내구재 소비 자산가격 위험 요인 GMM",
    title: "Durable Consumption-Based Asset Pricing Model with Foreign Factors for the Korean Stock Market",
    authors: ["Cheol-Keun Cho", "Bosung Jang"],
    year: 2023,
    publisher: "International Journal of Financial Studies (MDPI)",
    doi: "10.3390/ijfs11020062",
    url: "https://www.mdpi.com/2227-7072/11/2/62",
  },
  {
    topic: "포트폴리오·위험",
    question: "미국 주식의 ESG 점수와 점수 변화는 수익률·변동성과 어떤 관계일까?",
    keywords: "지속가능 투자 모멘텀 환경 사회 지배구조 패널 회귀",
    title: "The Effects of ESG Scores and ESG Momentum on Stock Returns and Volatility: Evidence from U.S. Markets",
    authors: ["Luis Jacob Escobar-Saldívar", "Dacio Villarreal-Samaniego", "Roberto J. Santillán-Salgado"],
    year: 2025,
    publisher: "Journal of Risk and Financial Management (MDPI)",
    doi: "10.3390/jrfm18070367",
    url: "https://www.mdpi.com/1911-8074/18/7/367",
  },
  {
    topic: "환율·유동성",
    question: "주식 거래가 어려울 때 받는 추가 수익은 시장 상황에 따라 달라질까?",
    keywords: "폴란드 바르샤바 유동성 프리미엄 시장 미시구조 거래비용 신흥국",
    title: "State-Dependent Stock Liquidity Premium: The Case of the Warsaw Stock Exchange",
    authors: ["Szymon Stereńczak"],
    year: 2020,
    publisher: "International Journal of Financial Studies (MDPI)",
    doi: "10.3390/ijfs8010013",
    url: "https://www.mdpi.com/2227-7072/8/1/13",
  },
  {
    topic: "자산가격",
    question: "중국 증시의 국면이 달라지면 주가를 설명하는 요인도 바뀔까?",
    keywords: "주식시장 팩터 마코프 국면 전환 파마 프렌치 CAPM",
    title: "Multi-Factor Asset-Pricing Models under Markov Regime Switches: Evidence from the Chinese Stock Market",
    authors: ["Jieting Chen", "Yuichiro Kawaguchi"],
    year: 2018,
    publisher: "International Journal of Financial Studies (MDPI)",
    doi: "10.3390/ijfs6020054",
    url: "https://www.mdpi.com/2227-7072/6/2/54",
  },
  {
    topic: "포트폴리오·위험",
    question: "기업의 차입 정책과 주가 변동성의 불확실성은 어떻게 연결될까?",
    keywords: "기업금융 부채 옵션 내재변동성 투자심리 변동성의 변동성 VOV",
    title: "Firm Policies and Uncertainty About Risk",
    authors: ["Adam Harper", "Yilun Lu", "Sumit Tembhurne"],
    year: 2025,
    publisher: "Journal of Risk and Financial Management (MDPI)",
    doi: "10.3390/jrfm18020096",
    url: "https://www.mdpi.com/1911-8074/18/2/96",
  },
  {
    topic: "자산가격",
    question: "브라질 증시를 설명하는 다섯 가지 요인만으로 충분할까?",
    keywords: "주식 수익률 팩터 모형 누락 요인 규모 가치 모멘텀 유동성",
    title: "Factor Sufficiency in Asset Pricing: An Application for the Brazilian Market",
    authors: ["Rafaela Dezidério dos Santos Rocha", "Márcio Laurini"],
    year: 2023,
    publisher: "International Journal of Financial Studies (MDPI)",
    doi: "10.3390/ijfs11040144",
    url: "https://www.mdpi.com/2227-7072/11/4/144",
  },
];

function searchKey(text: string) {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").normalize("NFC")
    .toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

export function findReadings(query: string, topic: ReadingTopic = "전체") {
  const terms = query.split(/\s+/u).map(searchKey).filter(Boolean);
  if (query.trim() && !terms.length) return [];
  return readingShelf.filter(paper => {
    if (topic !== "전체" && paper.topic !== topic) return false;
    const index = [
      paper.topic, paper.question, paper.keywords, paper.title, ...paper.authors,
      String(paper.year), paper.publisher, paper.doi,
    ].map(searchKey);
    return terms.every(term => index.some(value => value.includes(term)));
  });
}
