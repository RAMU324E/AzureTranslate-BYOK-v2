const BLOCKED_TRANSLATOR_HOSTS: readonly string[] = [
  "fanyi.baidu.com",
  "fanyi.youdao.com",
  "fanyi.qq.com",
  "fanyi.sogou.com",
  "fanyi.caiyunapp.com",
  "papago.naver.com",
  "translate.yandex.com",
  "translate.yandex.ru",
];

const BLOCKED_SENSITIVE_DOMAINS: readonly string[] = [
  "chase.com",
  "bankofamerica.com",
  "wellsfargo.com",
  "citi.com",
  "usbank.com",
  "pnc.com",
  "capitalone.com",
  "tdbank.com",
  "hsbc.co.uk",
  "barclays.co.uk",
  "lloydsbank.com",
  "natwest.com",
  "santander.co.uk",
  "nationwide.co.uk",
  "deutsche-bank.de",
  "commerzbank.de",
  "dzbank.de",
  "ing.de",
  "hypovereinsbank.de",
  "bnpparibas.fr",
  "credit-agricole.fr",
  "societegenerale.fr",
  "lcl.fr",
  "labanquepostale.fr",
  "bk.mufg.jp",
  "smbc.co.jp",
  "mizuhobank.com",
  "resonabank.co.jp",
  "shinseibank.com",
  "icbc.com.cn",
  "ccb.com",
  "boc.cn",
  "abchina.com",
  "cmbchina.com",
  "psbc.com",
  "cebbank.com",
  "cmbc.com.cn",
  "citicbank.com",
  "spdb.com.cn",
  "bankcomm.com",
  "cib.com.cn",
  "hxb.com.cn",
  "cbhb.com.cn",
  "czbank.com",
  "bankofbeijing.com.cn",
  "bankofshanghai.com",
  "hfbank.com.cn",
  "gdb.com.cn",
  "pingan.com",
  "rbcroyalbank.com",
  "td.com",
  "scotiabank.com",
  "cibc.com",
  "bmo.com",
  "commbank.com.au",
  "westpac.com.au",
  "anz.com.au",
  "nab.com.au",
  "macquarie.com.au",
  "sbi.co.in",
  "icicibank.com",
  "hdfcbank.com",
  "axisbank.com",
  "pnbindia.in",
  "bb.com.br",
  "itau.com.br",
  "bradesco.com.br",
  "santander.com.br",
  "caixa.gov.br",
  "sberbank.ru",
  "vtb.ru",
  "gazprombank.ru",
  "alfabank.ru",
  "rshb.ru",
  "bancosantander.es",
  "bbva.es",
  "caixabank.es",
  "bankia.es",
  "sabadell.com",
  "unicredit.it",
  "intesasanpaolo.com",
  "mps.it",
  "ubibanca.com",
  "bancobpm.it",
  "ing.nl",
  "rabobank.nl",
  "abnamro.nl",
  "volksbank.nl",
  "triodos.nl",
  "ubs.com",
  "credit-suisse.com",
  "raiffeisen.ch",
  "zkb.ch",
  "postfinance.ch",
];

function hostMatchesDomain(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

/** Return true for translator web UIs and sensitive banking/checkout portals. */
export function isBlockedSiteUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  const hostname = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname.toLowerCase();

  if (
    /^translate\.google\.(?:com|(?:co|com)\.[a-z]{2}|[a-z]{2,3})$/.test(hostname)
  ) {
    return true;
  }
  if (
    BLOCKED_TRANSLATOR_HOSTS.some((host) => hostMatchesDomain(hostname, host))
  ) {
    return true;
  }
  if (
    hostMatchesDomain(hostname, "deepl.com") &&
    /^\/(?:[a-z]{2}(?:-[a-z]{2,4})?\/)?translator(?:\/|$)/.test(pathname)
  ) {
    return true;
  }
  if (
    hostMatchesDomain(hostname, "bing.com") &&
    /^\/translator(?:\/|$)/.test(pathname)
  ) {
    return true;
  }
  if (
    hostMatchesDomain(hostname, "paypal.com") &&
    pathname.startsWith("/checkout")
  ) {
    return true;
  }
  if (
    BLOCKED_SENSITIVE_DOMAINS.some((domain) =>
      hostMatchesDomain(hostname, domain),
    )
  ) {
    return true;
  }

  return false;
}
