import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright";

const baseUrl = process.env.E2E_BASE_URL ?? "http://127.0.0.1:4173";
const supabaseUrl = process.env.SUPABASE_URL;
const anonKey = process.env.SUPABASE_ANON_KEY;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const jwtSecret = process.env.JWT_SECRET;

assert.ok(supabaseUrl && anonKey && serviceRoleKey && jwtSecret, "E2E requires ephemeral local Supabase credentials");
assert.ok(["127.0.0.1", "localhost", "::1"].includes(new URL(supabaseUrl).hostname), "E2E must never target a hosted Supabase project");
assert.ok(["127.0.0.1", "localhost", "::1"].includes(new URL(baseUrl).hostname), "E2E must use a local application server");

const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });
const userAEmail = `e2e-a-${randomUUID()}@example.test`;
const userBEmail = `e2e-b-${randomUUID()}@example.test`;
const password = `E2E-Local-${randomUUID()}-Aa1!`;
const userIds = [];
const titles = [
  "Impact of environmental determinants on malaria incidence: a systematic review",
  "Seasonal Variation and Abundance of Mosquito Fauna in Poultry Farms in Peninsular Malaysia",
];
const guestTitles = [
  ...titles,
  "Guest E2E synthetic study 3",
  "Guest E2E synthetic study 4",
  "Guest E2E synthetic study 5",
];
const pmids = ["43212500", "43200230"];
const guestPmids = [...pmids, "99990003", "99990004", "99990005"];

const pubmedXml = `<?xml version="1.0" encoding="UTF-8"?>
<PubmedArticleSet>
  <PubmedArticle>
    <MedlineCitation><PMID Version="1">43212500</PMID><Article PubModel="Electronic">
      <Journal><ISSN IssnType="Electronic">1471-2458</ISSN><JournalIssue CitedMedium="Internet"><Volume>26</Volume><Issue>1</Issue><PubDate><Year>2026</Year><Month>Sep</Month><Day>30</Day></PubDate></JournalIssue><Title>BMC public health</Title><ISOAbbreviation>BMC Public Health</ISOAbbreviation></Journal>
      <ArticleTitle>Impact of environmental determinants on malaria incidence: a systematic review</ArticleTitle>
      <Pagination></Pagination>
      <ELocationID EIdType="doi" ValidYN="Y">10.1186/s12889-026-29225-9</ELocationID>
      <AuthorList CompleteYN="Y">
        <Author ValidYN="Y"><LastName>Hossain</LastName><ForeName>Md Rasel</ForeName><Initials>MR</Initials></Author>
        <Author ValidYN="Y"><LastName>Faruk</LastName><ForeName>Mohammad Omar</ForeName><Initials>MO</Initials></Author>
        <Author ValidYN="Y"><LastName>Hossain</LastName><ForeName>Kabir</ForeName><Initials>K</Initials></Author>
        <Author ValidYN="Y"><LastName>Bhuiyan</LastName><ForeName>Md Eftayar Jahan</ForeName><Initials>MEJ</Initials></Author>
      </AuthorList>
      <Language>eng</Language>
      <PublicationTypeList><PublicationType UI="D016428">Journal Article</PublicationType></PublicationTypeList>
      <Abstract>
        <AbstractText Label="BACKGROUND AND AIMS">Malaria remains a major mosquito-borne infectious disease, transmitted primarily by female Anopheles mosquitoes, with its transmission strongly influenced by environmental conditions. This systematic review synthesizes the existing evidence on the relationship between environmental factors and malaria transmission. It identifies the environmental determinants most frequently investigated, evaluates the direction and consistency of their associations with malaria outcomes, and summarizes the analytical methods used in previous studies.</AbstractText>
        <AbstractText Label="METHODS">The included studies retrieved data from major bibliographic databases, including Web of Science, PubMed, and Scopus, to investigate the relationship between environmental factors and malaria transmission. A total of 53 studies met the eligibility criteria and were included in this systematic review. The most frequently examined environmental variables were temperature, precipitation, humidity, wind speed, air pressure, air pollution, and sky clarity. Regression- and correlation-based analyses were the predominant statistical approaches used to assess the associations between these environmental factors and malaria transmission.</AbstractText>
        <AbstractText Label="RESULTS">Most studies reported positive associations between temperature, humidity, and malaria transmission. The minimum temperature thresholds for Plasmodium falciparum (~ 18 °C) and Plasmodium vivax (~ 15 °C) were found to be crucial for transmission. Mosquito survival was shown to be enhanced by humidity levels above 60%, although breeding was aided by precipitation, particularly in dry environments. However, several studies found negative or non-significant relationships between malaria and environmental conditions, demonstrating variation among locations and study methods.</AbstractText>
        <AbstractText Label="CONCLUSION">This review shows that environmental determinants, notably temperature, humidity, and precipitation, have a major influence on malaria transmission, while their effects vary depending on the situation. These findings highlight the importance of incorporating environmental determinants into malaria surveillance and prediction models to improve early warning systems and support evidence-based malaria control strategies.</AbstractText>
      </Abstract>
    </Article></MedlineCitation>
    <PubmedData><ArticleIdList><ArticleId IdType="pubmed">43212500</ArticleId><ArticleId IdType="doi">10.1186/s12889-026-29225-9</ArticleId></ArticleIdList></PubmedData>
  </PubmedArticle>
  <PubmedArticle>
    <MedlineCitation><PMID Version="1">43200230</PMID><Article PubModel="Electronic">
      <Journal><ISSN IssnType="Electronic">1557-7759</ISSN><JournalIssue CitedMedium="Internet"><Volume>26</Volume><Issue>1</Issue><PubDate><Year>2026</Year><Month>Dec</Month><Day>16</Day></PubDate></JournalIssue><Title>Vector borne and zoonotic diseases (Larchmont, N.Y.)</Title><ISOAbbreviation>Vector Borne Zoonotic Dis</ISOAbbreviation></Journal>
      <ArticleTitle>Seasonal Variation and Abundance of Mosquito Fauna in Poultry Farms in Peninsular Malaysia</ArticleTitle>
      <ELocationID EIdType="doi" ValidYN="Y">10.1177/15303667261516283</ELocationID>
      <AuthorList CompleteYN="Y">
        <Author ValidYN="Y"><LastName>Gimba</LastName><ForeName>Fufa Ido</ForeName><Initials>FI</Initials></Author>
        <Author ValidYN="Y"><LastName>Ola-Fadunsin</LastName><ForeName>Shola David</ForeName><Initials>SD</Initials></Author>
        <Author ValidYN="Y"><LastName>Abdullah</LastName><ForeName>Donea Abdulrazak</ForeName><Initials>DA</Initials></Author>
        <Author ValidYN="Y"><LastName>Zakaria</LastName><ForeName>Aida</ForeName><Initials>A</Initials></Author>
        <Author ValidYN="Y"><LastName>Lin</LastName><ForeName>Lee Col</ForeName><Initials>LC</Initials></Author>
        <Author ValidYN="Y"><LastName>Sani</LastName><ForeName>Rehana A</ForeName><Initials>RA</Initials></Author>
        <Author ValidYN="Y"><LastName>Babjee</LastName><ForeName>Shaik M A</ForeName><Initials>SMA</Initials></Author>
        <Author ValidYN="Y"><LastName>Alkateb</LastName><ForeName>Yahya Natiq Mohammed</ForeName><Initials>YNM</Initials></Author>
        <Author ValidYN="Y"><LastName>Jeffrey</LastName><ForeName>John</ForeName><Initials>J</Initials></Author>
        <Author ValidYN="Y"><LastName>Sharma</LastName><ForeName>Reuben S K</ForeName><Initials>RSK</Initials></Author>
      </AuthorList>
      <Language>eng</Language>
      <PublicationTypeList><PublicationType UI="D016428">Journal Article</PublicationType></PublicationTypeList>
      <Abstract><AbstractText> Aim: The aim of this study was to evaluate the seasonal variation and abundance of mosquitoes in poultry farm in Peninsular Malaysia. Material and Method: Two CDC (Center for Disease Control and Prevention) light traps, which were baited with carbon dioxide (CDC-CO2), two with ultraviolet light (CDC-UV), and two with fluorescent light (CDC-FI), were set in two selected poultry farms over a period of 1 year for capturing mosquitoes. A total of 1900 mosquitoes were collected from the 2 poultry farms. The mosquito's capture was done at the middle of each month. Three days were spent sampling the mosquitoes on each farm totaling 6 days sampling in each month. Result: The results revealed mosquito species belonging to 8 genera (Armigeres, Aedes, Anopheles, Culex Mansonia, Mimomyia, Uranotaenia, and Verrallina) with 31 different species, which are known vectors of different animal and human diseases (leucocytozoonosis, yellow fever, arboviruses, bancroftian filariasis, malaria, etc.). Armigeres subalbatus was the most common mosquito trapped 859 (45.2%), followed by Culex quinquefasciatus 434 (22.8%), Culex gelidus 177 (9.3%), Aedes albopictus 83 (4.37%), Culex vishnui 80 (4.21%), and Culex tritaeniorhynchus 58 (3.05%). The other species were represented by less than three individuals. Conclusion: There was no significant correlation between climatic variables (rainfall and temperature) and the abundance of mosquitoes on the poultry farms. This survey demonstrated that there exists a high diversity of mosquitoes in the vicinity of poultry farms comprising 31 species from 8 genera.</AbstractText></Abstract>
    </Article></MedlineCitation>
    <PubmedData><ArticleIdList><ArticleId IdType="pubmed">43200230</ArticleId><ArticleId IdType="doi">10.1177/15303667261516283</ArticleId></ArticleIdList></PubmedData>
  </PubmedArticle>
</PubmedArticleSet>`;

const syntheticGuestArticles = [3, 4, 5].map((number) => {
  const pmid = `9999000${number}`;
  return `<PubmedArticle>
    <MedlineCitation><PMID Version="1">${pmid}</PMID><Article PubModel="Electronic">
      <Journal><JournalIssue><PubDate><Year>2026</Year></PubDate></JournalIssue><Title>Guest E2E Test Journal</Title><ISOAbbreviation>Guest E2E Test J</ISOAbbreviation></Journal>
      <ArticleTitle>Guest E2E synthetic study ${number}</ArticleTitle>
      <AuthorList CompleteYN="Y"><Author ValidYN="Y"><LastName>Fixture</LastName><ForeName>Author ${number}</ForeName><Initials>FA</Initials></Author></AuthorList>
      <Language>eng</Language>
      <PublicationTypeList><PublicationType UI="D016428">Journal Article</PublicationType></PublicationTypeList>
      <Abstract><AbstractText Label="BACKGROUND">Synthetic browser test fixture for temporary comparison limits.</AbstractText></Abstract>
    </Article></MedlineCitation>
    <PubmedData><ArticleIdList><ArticleId IdType="pubmed">${pmid}</ArticleId></ArticleIdList></PubmedData>
  </PubmedArticle>`;
}).join("");
const guestPubmedXml = pubmedXml.replace("</PubmedArticleSet>", `${syntheticGuestArticles}</PubmedArticleSet>`);

function createExpiredJwt(subject) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ aud: "authenticated", exp: now - 60, iat: now - 120, iss: "supabase", role: "authenticated", sub: subject })).toString("base64url");
  const unsigned = `${header}.${payload}`;
  return `${unsigned}.${createHmac("sha256", jwtSecret).update(unsigned).digest("base64url")}`;
}

async function createUser(email) {
  const result = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  assert.ifError(result.error);
  assert.ok(result.data.user?.id);
  userIds.push(result.data.user.id);
  return { id: result.data.user.id, email };
}

async function signIn(page, user, { navigateToAuth = true, reloadAfterSignIn = true } = {}) {
  if (navigateToAuth) await page.goto(`${baseUrl}/auth`);

  // A Playwright click can occur before React attaches handlers. Prove the
  // client-side mode transition by observing the submit button change, retrying
  // only while that observable React state transition has not happened.
  async function selectMode(tabLabel, submitLabel) {
    const tab = page.getByRole("button", { name: tabLabel, exact: true });
    const submit = page.locator("form").getByRole("button", { name: submitLabel, exact: true });
    let lastError;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      await tab.click();
      try {
        await submit.waitFor({ state: "visible", timeout: 1000 });
        return;
      } catch (error) {
        lastError = error;
      }
    }
    throw new Error(`React auth mode transition did not occur for "${tabLabel}". Last observation: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
  }

  await selectMode("Create account", "Create account");
  await selectMode("Sign in", "Sign in");

  const emailInput = page.getByLabel("Email address");
  const passwordInput = page.getByLabel("Password");
  await emailInput.waitFor({ state: "visible" });
  await passwordInput.waitFor({ state: "visible" });
  await emailInput.fill(user.email);
  await passwordInput.fill(password);

  const formState = await page.locator("form").evaluate(form => {
    const email = form.querySelector('input[type="email"]');
    const password = form.querySelector('input[type="password"]');
    return {
      emailPresent: Boolean(email?.value),
      passwordPresent: Boolean(password?.value),
      valid: form.checkValidity(),
    };
  });
  assert.deepEqual(formState, { emailPresent: true, passwordPresent: true, valid: true }, "auth form must contain valid test credentials before submit");
  assert.equal(new URL(page.url()).search, "", "auth page must not have a native GET query before submit");

  const authResponsePromise = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.origin === new URL(supabaseUrl).origin &&
      url.pathname === "/auth/v1/token" &&
      response.request().method() === "POST";
  }, { timeout: 15000 });

  await page.locator("form").getByRole("button", { name: "Sign in", exact: true }).click();
  const authResponse = await authResponsePromise;
  assert.equal(authResponse.status(), 200, `Supabase password authentication must succeed (HTTP ${authResponse.status()})`);

  await page.waitForFunction(
    () => window.location.pathname === "/saved" || Boolean(document.querySelector('[role="alert"]')),
    undefined,
    { timeout: 15000 },
  );
  if (new URL(page.url()).pathname !== "/saved") {
    const authError = await page.locator('[role="alert"]').innerText().catch(() => "No accessible authentication error was rendered.");
    throw new Error(`Sign-in did not reach /saved. Current URL: ${page.url()}. Authentication UI error: ${authError}`);
  }

  // Reload proves that the authenticated session survives a full document
  // navigation rather than merely keeping client-side route state.
  if (reloadAfterSignIn) {
    await page.reload();
    await page.waitForURL(url => url.pathname === "/saved", { timeout: 10000 });
  }
}

async function waitForReactSearchHydration(page) {
  const probeTerm = "SGLT2 inhibitors heart failure";
  const probe = page.getByRole("button", { name: probeTerm, exact: true });
  let lastError;
  // The suggestion is a React onClick control outside the search form, so a
  // successful URL transition proves this route's client handler is active
  // without allowing a native form GET to masquerade as a search.
  for (let attempt = 0; attempt < 12; attempt += 1) {
    await probe.click();
    try {
      await page.waitForURL(
        url => url.pathname === "/search" && url.searchParams.get("q") === probeTerm,
        { timeout: 750 },
      );
      await page.waitForFunction(
        expected => {
          const input = document.querySelector('input[placeholder="e.g. vitamin D supplementation fracture prevention"]');
          return input instanceof HTMLInputElement && input.value === expected;
        },
        probeTerm,
        { timeout: 3000 },
      );
      return probeTerm;
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`React search route did not become interactive after 12 observable probes. Last observation: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
}

async function assertMobileViewport(page, expectedWidth, label) {
  const metrics = await page.evaluate(() => {
    const nav = document.querySelector("nav.fixed");
    const links = nav ? Array.from(nav.querySelectorAll("a")) : [];
    const boxes = links.map(link => {
      const rect = link.getBoundingClientRect();
      return { label: link.innerText.trim(), x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom };
    });
    return {
      viewportWidth: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      bodyWidth: document.body.scrollWidth,
      navPresent: Boolean(nav),
      navLinks: boxes,
      mainRight: document.querySelector("main")?.getBoundingClientRect().right ?? null,
    };
  });
  assert.equal(metrics.viewportWidth, expectedWidth, `${label}: expected mobile viewport width`);
  assert.ok(metrics.navPresent, `${label}: bottom mobile navigation must be present`);
  assert.deepEqual(metrics.navLinks.map(link => link.label), ["Dashboard", "Search", "Compare", "Planner", "Saved", "Account"], `${label}: all six mobile navigation destinations must remain visible`);
  assert.ok(metrics.documentWidth <= expectedWidth, `${label}: page must not overflow horizontally (document ${metrics.documentWidth}px > viewport ${expectedWidth}px)`);
  assert.ok(metrics.bodyWidth <= expectedWidth, `${label}: body must not overflow horizontally (body ${metrics.bodyWidth}px > viewport ${expectedWidth}px)`);
  for (const link of metrics.navLinks) {
    assert.ok(link.x >= 0 && link.right <= expectedWidth, `${label}: ${link.label} navigation item must remain inside the viewport`);
    assert.ok(link.height >= 36, `${label}: ${link.label} navigation tap target must be at least 36px high`);
  }
  for (let index = 1; index < metrics.navLinks.length; index += 1) {
    assert.ok(metrics.navLinks[index - 1].right <= metrics.navLinks[index].x + 1, `${label}: mobile navigation items must not overlap`);
  }
  return metrics;
}

async function main() {
  const browserDiagnostics = [];
  const emptySearchGetRequests = [];
  let browser;
  let contextA;
  let pageA;
  let diagnosticPage;
  try {
    const userA = await createUser(userAEmail);
    const userB = await createUser(userBEmail);
    const userC = await createUser(`e2e-mobile-${randomUUID()}@example.test`);
    browser = await chromium.launch({ headless: true });
    contextA = await browser.newContext({ acceptDownloads: true });
    pageA = await contextA.newPage();
    diagnosticPage = pageA;
  pageA.on("request", request => {
    const rawUrl = request.url();
    const url = new URL(rawUrl);
    if (
      request.method() === "GET" &&
      url.origin === new URL(baseUrl).origin &&
      url.pathname === "/search" &&
      url.search === "" &&
      rawUrl.includes("/search?")
    ) {
      emptySearchGetRequests.push(rawUrl);
    }
  });
  pageA.on("pageerror", error => browserDiagnostics.push({ type: "pageerror", message: error.message }));
  pageA.on("console", message => {
    if (message.type() === "error") browserDiagnostics.push({ type: "console-error", message: message.text() });
  });
  pageA.on("request", request => {
    const url = new URL(request.url());
    if (url.origin === new URL(supabaseUrl).origin && (url.pathname.startsWith("/auth/v1/") || url.pathname.startsWith("/rest/v1/"))) {
      browserDiagnostics.push({ type: "supabase-request", method: request.method(), path: url.pathname });
    }
  });
  pageA.on("requestfailed", request => {
    const url = new URL(request.url());
    if (url.origin === new URL(supabaseUrl).origin) {
      browserDiagnostics.push({ type: "supabase-request-failed", method: request.method(), path: url.pathname, error: request.failure()?.errorText ?? "unknown" });
    }
  });
  pageA.on("response", async response => {
    const url = new URL(response.url());
    if (url.origin !== new URL(supabaseUrl).origin || !(url.pathname.startsWith("/auth/v1/") || url.pathname.startsWith("/rest/v1/"))) return;
    const entry = { type: "supabase-response", status: response.status(), path: url.pathname };
    if (!response.ok()) entry.errorBody = (await response.text().catch(() => "")).slice(0, 2000);
    browserDiagnostics.push(entry);
  });

  await pageA.route(/eutils\.ncbi\.nlm\.nih\.gov\/entrez\/eutils\/esearch\.fcgi/, route => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ esearchresult: { count: "2", retmax: "2", retstart: "0", idlist: pmids } }),
  }));
  await pageA.route(/eutils\.ncbi\.nlm\.nih\.gov\/entrez\/eutils\/efetch\.fcgi/, route => route.fulfill({
    status: 200, contentType: "application/xml; charset=utf-8", body: pubmedXml,
  }));
  await pageA.route(/api\.openalex\.org|www\.ebi\.ac\.uk\/europepmc|api\.crossref\.org/, route => route.abort());

    await signIn(pageA, userA);
    await pageA.goto(`${baseUrl}/search`);
    await waitForReactSearchHydration(pageA);
    const searchInput = pageA.getByPlaceholder("e.g. vitamin D supplementation fracture prevention");
    await searchInput.fill("malaria");
    assert.equal(await searchInput.inputValue(), "malaria", "React-controlled search input must retain the entered query");
    await pageA.getByRole("button", { name: "Search", exact: true }).click();
    await pageA.waitForURL(
      url => url.pathname === "/search" && url.searchParams.get("q") === "malaria",
      { timeout: 5000 },
    );
    assert.deepEqual(emptySearchGetRequests, [], "React search submission must not issue an empty native GET to /search?");

    for (const title of titles) await pageA.getByRole("heading", { name: title, exact: true }).waitFor({ state: "visible", timeout: 20000 });
    assert.equal(await pageA.locator("article").count(), 2, "the two distinct source records must remain separate");
    const sourceLink = pageA.getByRole("link", { name: /PubMed · PMID: 43212500/ }).first();
    assert.equal(await sourceLink.getAttribute("href"), "https://pubmed.ncbi.nlm.nih.gov/43212500/");
    assert.ok(await pageA.getByText("Abstract source record: PubMed · PMID: 43212500", { exact: false }).count(), "abstract must display its exact PubMed source attribution");

    for (const title of titles) {
      const article = pageA.locator("article").filter({ has: pageA.getByRole("heading", { name: title, exact: true }) });
      const saveResponsePromise = pageA.waitForResponse(response => {
        const url = new URL(response.url());
        return url.origin === new URL(supabaseUrl).origin &&
          url.pathname === "/rest/v1/saved_studies" &&
          response.request().method() === "POST";
      }, { timeout: 15000 });
      await article.getByRole("button", { name: "Save Study", exact: true }).click();
      const saveResponse = await saveResponsePromise;
      assert.equal(saveResponse.status(), 201, `saving "${title}" must create exactly one saved-study row`);
      // aria-label is the accessible name ("Unsave study"); "Saved" is the
      // visible label. Assert both semantics rather than querying the wrong name.
      const savedButton = article.getByRole("button", { name: "Unsave study", exact: true });
      await savedButton.waitFor({ state: "visible" });
      assert.equal(await savedButton.getAttribute("aria-pressed"), "true", `"${title}" must expose its saved state`);
      assert.equal((await savedButton.innerText()).trim(), "Saved", `"${title}" must display the Saved label`);
    }

    await pageA.goto(`${baseUrl}/saved`);
    await pageA.getByRole("heading", { name: "Saved References" }).waitFor();
    // The route first renders its explicit loading state while the authenticated
    // saved_studies read completes. Wait for that state to resolve before counting rows.
    await pageA.getByRole("status").waitFor({ state: "hidden", timeout: 15000 });
    assert.equal(await pageA.locator("ol li").count(), 2, "both saved records must be restored from the local database");
    const savedText = await pageA.locator("ol").innerText();
    for (const title of titles) assert.ok(savedText.includes(title), `Vancouver list must contain ${title}`);

    await contextA.grantPermissions(["clipboard-read", "clipboard-write"]);
    await pageA.getByRole("button", { name: "Copy all (Vancouver)" }).click();
    const vancouver = await pageA.evaluate(() => navigator.clipboard.readText());
    for (const title of titles) assert.ok(vancouver.includes(title), "Vancouver clipboard export must preserve each study title");

    const [risDownload] = await Promise.all([
      pageA.waitForEvent("download"),
      pageA.getByRole("button", { name: "Export RIS" }).click(),
    ]);
    const risPath = await risDownload.path();
    assert.ok(risPath);
    const ris = await readFile(risPath, "utf8");
    assert.ok(ris.includes("TY  - JOUR"));
    for (const pmid of pmids) {
      assert.ok(ris.includes(`AN  - PMID: ${pmid}`), `RIS must preserve PMID ${pmid}`);
      assert.ok(ris.includes(`https://pubmed.ncbi.nlm.nih.gov/${pmid}/`), `RIS must preserve PubMed provenance for ${pmid}`);
    }

    const [bibDownload] = await Promise.all([
      pageA.waitForEvent("download"),
      pageA.getByRole("button", { name: "Export BibTeX" }).click(),
    ]);
    const bibPath = await bibDownload.path();
    assert.ok(bibPath);
    const bib = await readFile(bibPath, "utf8");
    assert.equal((bib.match(/@article\{/g) ?? []).length, 2, "BibTeX must keep two independent entries");
    for (const pmid of pmids) assert.ok(bib.includes(`pmid = {${pmid}}`), `BibTeX must preserve PMID ${pmid}`);

    await pageA.goto(`${baseUrl}/compare`);
    await pageA.getByRole("heading", { name: "Compare Evidence" }).waitFor();
    const checkboxes = pageA.getByRole("checkbox");
    // A full document navigation remounts the module-level saved-library store.
    // The heading renders before its authenticated Supabase read resolves, so
    // wait for the two saved-study controls rather than asserting on first paint.
    await checkboxes.nth(1).waitFor({ state: "visible", timeout: 15000 });
    assert.equal(await checkboxes.count(), 2, "comparison must offer two distinct saved studies");
    await checkboxes.nth(0).check();
    await checkboxes.nth(1).check();
    await pageA.getByText("2 / 4", { exact: true }).waitFor();
    const compareText = await pageA.locator("main").innerText();
    for (const title of titles) assert.ok(compareText.includes(title), "comparison must retain both separate study titles");

    // Dedicated touch-enabled mobile browser journey at two common Android viewport widths.
    // This uses a separate account so save/readback assertions are independent of the desktop journey.
    const mobileContext = await browser.newContext({
      viewport: { width: 360, height: 800 },
      screen: { width: 360, height: 800 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      acceptDownloads: true,
    });
    const mobilePage = await mobileContext.newPage();
    await mobileContext.grantPermissions(["clipboard-read", "clipboard-write"]);
    await mobilePage.route(/eutils\.ncbi\.nlm\.nih\.gov\/entrez\/eutils\/esearch\.fcgi/, route => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ esearchresult: { count: "2", retmax: "2", retstart: "0", idlist: pmids } }),
    }));
    await mobilePage.route(/eutils\.ncbi\.nlm\.nih\.gov\/entrez\/eutils\/efetch\.fcgi/, route => route.fulfill({
      status: 200, contentType: "application/xml; charset=utf-8", body: pubmedXml,
    }));
    // Keep the mobile run deterministic and offline for secondary providers.
    // Empty successful responses avoid Chromium's generic ERR_FAILED console noise
    // caused by intentionally aborting these requests.
    await mobilePage.route(/api\.openalex\.org|www\.ebi\.ac\.uk\/europepmc|api\.crossref\.org/, route => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({}),
    }));
    await signIn(mobilePage, userC);
    await mobilePage.getByText("Synced to your MedResearch account.", { exact: false }).waitFor({ state: "visible" });
    // The Saved route starts an authenticated read after the session label renders.
    // Let that read settle before navigating away, otherwise Chromium aborts the
    // in-flight Auth request and the store correctly reports a failed load.
    await mobilePage.getByRole("status").waitFor({ state: "hidden", timeout: 15000 });
    const mobileDiagnostics = [];
    mobilePage.on("pageerror", error => mobileDiagnostics.push({ type: "pageerror", message: error.message }));
    mobilePage.on("console", message => {
      if (message.type() === "error") mobileDiagnostics.push({ type: "console-error", message: message.text() });
    });
    await mobilePage.goto(`${baseUrl}/search`);
    await mobilePage.getByPlaceholder("e.g. vitamin D supplementation fracture prevention").waitFor({ state: "visible" });
    await assertMobileViewport(mobilePage, 360, "Search at 360x800");
    const mobileSearchInput = mobilePage.getByPlaceholder("e.g. vitamin D supplementation fracture prevention");
    const searchBox = await mobileSearchInput.boundingBox();
    const searchButtonBox = await mobilePage.getByRole("button", { name: "Search", exact: true }).boundingBox();
    assert.ok(searchBox && searchBox.width >= 180 && searchBox.x >= 0 && searchBox.x + searchBox.width <= 360, "mobile search input must be visible and usable within 360px");
    assert.ok(searchButtonBox && searchButtonBox.x >= 0 && searchButtonBox.x + searchButtonBox.width <= 360, "mobile Search button must remain within 360px");
    await mobileSearchInput.fill("malaria");
    await mobilePage.getByRole("button", { name: "Search", exact: true }).tap();
    await mobilePage.waitForURL(url => url.pathname === "/search" && url.searchParams.get("q") === "malaria", { timeout: 5000 });
    for (const title of titles) await mobilePage.getByRole("heading", { name: title, exact: true }).waitFor({ state: "visible", timeout: 20000 });
    const mobileArticle = mobilePage.locator("article").filter({ has: mobilePage.getByRole("heading", { name: titles[0], exact: true }) });
    const mobileSaveButtonBox = await mobileArticle.getByRole("button", { name: "Save Study", exact: true }).boundingBox();
    assert.ok(mobileSaveButtonBox && mobileSaveButtonBox.x >= 0 && mobileSaveButtonBox.x + mobileSaveButtonBox.width <= 360, "mobile Save Study control must remain within the viewport");
    await mobileArticle.getByRole("button", { name: "Save Study", exact: true }).tap();
    await mobileArticle.getByRole("button", { name: "Unsave study", exact: true }).waitFor({ state: "visible", timeout: 15000 });
    await mobilePage.getByRole("link", { name: "Saved", exact: true }).tap();
    await mobilePage.getByRole("heading", { name: "Saved References" }).waitFor();
    await mobilePage.getByRole("status").waitFor({ state: "hidden", timeout: 15000 });
    assert.equal(await mobilePage.locator("ol li").count(), 1, "mobile saved references must restore the saved study");
    await mobilePage.getByRole("button", { name: "Copy all (Vancouver)" }).tap();
    const mobileVancouver = await mobilePage.evaluate(() => navigator.clipboard.readText());
    assert.ok(mobileVancouver.includes(titles[0]), "mobile Vancouver copy must preserve the saved study title");
    const [mobileRisDownload] = await Promise.all([
      mobilePage.waitForEvent("download"),
      mobilePage.getByRole("button", { name: "Export RIS" }).tap(),
    ]);
    const mobileRisPath = await mobileRisDownload.path();
    assert.ok(mobileRisPath, "mobile RIS export must produce a download");
    const mobileRis = await readFile(mobileRisPath, "utf8");
    assert.ok(mobileRis.includes(`AN  - PMID: ${pmids[0]}`), "mobile RIS export must preserve the PMID");
    await mobilePage.getByRole("link", { name: "Compare", exact: true }).tap();
    await mobilePage.getByRole("heading", { name: "Compare Evidence" }).waitFor();
    await mobilePage.getByRole("checkbox").waitFor({ state: "visible", timeout: 15000 });
    await mobilePage.getByRole("checkbox").check();
    await mobilePage.getByText("1 / 4", { exact: true }).waitFor();
    const mobileCompareText = await mobilePage.locator("main").innerText();
    assert.ok(mobileCompareText.includes(titles[0]), "mobile comparison must show the selected saved study");
    await assertMobileViewport(mobilePage, 360, "Compare at 360x800");
    await mobilePage.setViewportSize({ width: 390, height: 844 });
    await assertMobileViewport(mobilePage, 390, "Compare at 390x844");
    await mobilePage.screenshot({ path: "e2e-artifacts/mobile-compare-390x844.png", fullPage: true });
    assert.deepEqual(mobileDiagnostics, [], "mobile research journey must not produce browser page or console errors");
    await writeFile(
      "e2e-artifacts/mobile-e2e-success.json",
      JSON.stringify({
        status: "passed",
        viewports: ["360x800", "390x844"],
        checks: {
          touchEnabledMobileContext: true,
          sixNavigationDestinationsVisible: true,
          noHorizontalOverflow: true,
          navigationTargetsInsideViewportAndNonOverlapping: true,
          searchInputAndButtonUsable: true,
          saveStudyByTouch: true,
          savedReferenceReadback: true,
          vancouverClipboardCopy: true,
          risDownloadAndPmidProvenance: true,
          compareSavedStudyByTouch: true,
          mobileBrowserErrors: mobileDiagnostics.length,
        },
      }, null, 2),
    );
    await mobileContext.close();

    const contextB = await browser.newContext();
    const pageB = await contextB.newPage();
    await signIn(pageB, userB);
    await pageB.getByText("No saved references yet.", { exact: false }).waitFor({ state: "visible" });
    const userARlsFixture = await admin.from("saved_studies").select("id").eq("user_id", userA.id);
    assert.ifError(userARlsFixture.error);
    assert.equal(userARlsFixture.data.length, 2, "RLS isolation proof requires the first account's two rows to exist");

    // Query as authenticated user B without a user_id filter. An empty result
    // proves the database RLS policy, not merely the application's client filter,
    // prevents account B from reading account A's saved studies.
    const userBDatabaseClient = createClient(supabaseUrl, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const userBDatabaseSession = await userBDatabaseClient.auth.signInWithPassword({
      email: userB.email,
      password,
    });
    assert.ifError(userBDatabaseSession.error);
    const userBUnfilteredRows = await userBDatabaseClient.from("saved_studies").select("id,user_id");
    assert.ifError(userBUnfilteredRows.error);
    assert.deepEqual(userBUnfilteredRows.data, [], "authenticated account B must not read account A rows through an unfiltered query");

    const userBRows = await admin.from("saved_studies").select("pmid").eq("user_id", userB.id);
    assert.ifError(userBRows.error);
    assert.deepEqual(userBRows.data, [], "second account must not inherit the first account's saved records");

    await pageA.goto(`${baseUrl}/auth`);
    const authStorageBeforeSignOut = await pageA.evaluate(() =>
      Object.keys(localStorage).filter(key => key.endsWith("-auth-token")),
    );
    assert.ok(authStorageBeforeSignOut.length > 0, "account A session must be persisted in this browser context before sign-out");
    await pageA.getByRole("button", { name: "Sign out", exact: true }).click();
    await pageA.getByText("You have signed out.", { exact: true }).waitFor();
    const authStorageAfterSignOut = await pageA.evaluate(() =>
      Object.keys(localStorage).filter(key => key.endsWith("-auth-token")),
    );
    assert.deepEqual(authStorageAfterSignOut, [], "sign-out must remove persisted Supabase auth tokens from the same browser context");
    await pageA.goto(`${baseUrl}/saved`);
    await pageA.getByText("Saved references are available with a MedResearch account.").waitFor({ state: "visible" });
    await pageA.getByRole("link", { name: "Sign in or create an account", exact: true }).waitFor({ state: "visible" });
    const userARows = await admin.from("saved_studies").select("pmid").eq("user_id", userA.id).order("pmid");
    assert.ifError(userARows.error);
    assert.deepEqual(userARows.data.map(row => row.pmid), [...pmids].sort(), "first account's records must persist after sign-out");

    // Reuse the same browser context for the second account. This proves an
    // account transition cannot render the previous account's in-memory library.
    await signIn(pageA, userB);
    await pageA.goto(`${baseUrl}/saved`);
    await pageA.getByText("No saved references yet.", { exact: false }).waitFor({ state: "visible" });
    assert.equal(await pageA.locator("ol li").count(), 0, "switching accounts in the same browser context must not reveal the previous account's saved studies");
    const guestContext = await browser.newContext();
    const guestPage = await guestContext.newPage();
    const guestPageErrors = [];
    const guestSupabaseRequests = [];
    const guestServerPostRequests = [];
    const guestAiRequests = [];
    const guestNetworkDiagnostics = [];
    const guestWebSocketDiagnostics = [];
    const guestWorkerDiagnostics = [];
    const guestServiceWorkerDiagnostics = [];
    const classifyGuestNetwork = rawUrl => {
      const url = new URL(rawUrl);
      const host = url.hostname.toLowerCase();
      if (url.origin === new URL(supabaseUrl).origin) return "supabase";
      if (url.origin === new URL(baseUrl).origin) return "same-origin";
      if (host === "ai.gateway.lovable.dev" || host === "api.openai.com" ||
          host === "api.anthropic.com" || host === "generativelanguage.googleapis.com" ||
          host === "api.groq.com" || host === "api.together.xyz" ||
          host === "api.deepseek.com" || host === "api.mistral.ai" ||
          host === "gateway.ai.cloudflare.com") return "ai-provider";
      if (host === "eutils.ncbi.nlm.nih.gov" || host === "pubmed.ncbi.nlm.nih.gov") return "pubmed";
      if (host === "www.ebi.ac.uk" || host.endsWith(".ebi.ac.uk")) return "europe-pmc";
      if (host === "api.openalex.org") return "openalex";
      if (host === "api.crossref.org") return "crossref";
      return "other-external";
    };
    const recordGuestNetwork = (type, request, status) => {
      const url = new URL(request.url());
      const category = classifyGuestNetwork(request.url());
      const entry = { type, category, method: request.method(), path: url.pathname };
      if (typeof status === "number") entry.status = status;
      guestNetworkDiagnostics.push(entry);
      if (category === "supabase" && (url.pathname.startsWith("/auth/v1/") || url.pathname.startsWith("/rest/v1/"))) {
        guestSupabaseRequests.push({ method: request.method(), path: url.pathname });
      }
      if (category === "same-origin" && request.method() === "POST") {
        guestServerPostRequests.push({ method: request.method(), path: url.pathname });
      }
      if (category === "ai-provider") guestAiRequests.push({ method: request.method(), host: url.hostname, path: url.pathname });
    };
    guestPage.on("pageerror", error => guestPageErrors.push(error.message));
    // BrowserContext events cover every page in this guest session, not only
    // the first page. Record paths and categories only; never record query
    // strings, headers, request bodies, tokens, or medical search terms.
    guestContext.on("request", request => recordGuestNetwork("request", request));
    guestContext.on("response", response => recordGuestNetwork("response", response.request(), response.status()));
    guestContext.on("requestfailed", request => recordGuestNetwork("requestfailed", request));
    guestPage.on("websocket", socket => {
      const url = new URL(socket.url());
      guestWebSocketDiagnostics.push({ category: classifyGuestNetwork(socket.url()), host: url.hostname, path: url.pathname });
    });
    guestContext.on("serviceworker", worker => {
      const url = new URL(worker.url());
      guestServiceWorkerDiagnostics.push({ host: url.hostname, path: url.pathname });
    });
    guestPage.on("worker", worker => {
      const url = new URL(worker.url());
      guestWorkerDiagnostics.push({ host: url.hostname, path: url.pathname });
    });

    // Guest-only route transitions must stay within the SPA so module-memory
    // comparison state survives until the authentication lifecycle clears it.
    diagnosticPage = guestPage;
    // Verify the dashboard exposes the no-account entry point and routes guests into search.
    await guestPage.goto(`${baseUrl}/`);
    await guestPage.getByRole("link", { name: "Try as guest", exact: true }).click();
    await guestPage.waitForURL(url => url.pathname === "/search", { timeout: 10000 });
    // Guest Saved References must explain the account requirement and offer a clear sign-in path.
    await guestPage.goto(`${baseUrl}/saved`);
    await guestPage.getByText("Saved references are available with a MedResearch account.").waitFor({ state: "visible" });
    await guestPage.getByRole("link", { name: "Sign in or create an account", exact: true }).waitFor({ state: "visible" });
    await guestPage.getByRole("link", { name: "Continue searching", exact: true }).waitFor({ state: "visible" });
    // Verify that Guest Planner drafts remain usable in memory only and disappear on reload.
    await guestPage.goto(`${baseUrl}/planner`);
    await guestPage.waitForFunction(() => {
      const input = document.querySelector('input[placeholder="e.g. adults with type 2 diabetes"]');
      return input instanceof HTMLInputElement && !input.disabled;
    }, undefined, { timeout: 15000 });
    await guestPage.getByLabel("Population / Problem").fill("Adults with type 2 diabetes");
    await guestPage.getByLabel("Intervention / Exposure").fill("SGLT2 inhibitors");
    await guestPage.getByLabel("Outcome").fill("hospitalization for heart failure");
    await guestPage.getByText("In Adults with type 2 diabetes, does SGLT2 inhibitors affect hospitalization for heart failure?").waitFor();
    const guestDraftStorageContainsPico = await guestPage.evaluate((draftValues) => {
      const entries = [
        ...Object.entries(localStorage),
        ...Object.entries(sessionStorage),
      ];
      return draftValues.some((draftValue) =>
        entries.some(([key, value]) => key.includes(draftValue) || value.includes(draftValue)),
      );
    }, [
      "Adults with type 2 diabetes",
      "SGLT2 inhibitors",
      "hospitalization for heart failure",
    ]);
    assert.equal(guestDraftStorageContainsPico, false, "Guest Planner PICO content must not be persisted in browser storage");
    await guestPage.reload();
    await guestPage.waitForFunction(() => {
      const input = document.querySelector('input[placeholder="e.g. adults with type 2 diabetes"]');
      return input instanceof HTMLInputElement && !input.disabled;
    }, undefined, { timeout: 15000 });
    assert.equal(await guestPage.getByLabel("Population / Problem").inputValue(), "", "reloading Guest Planner must clear the in-memory draft");

    // Search and compare four source-linked studies as a guest, then verify a fifth is blocked.
    await guestPage.route(/eutils\.ncbi\.nlm\.nih\.gov\/entrez\/eutils\/esearch\.fcgi/, route => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ esearchresult: { count: String(guestPmids.length), retmax: String(guestPmids.length), retstart: "0", idlist: guestPmids } }),
    }));
    await guestPage.route(/eutils\.ncbi\.nlm\.nih\.gov\/entrez\/eutils\/efetch\.fcgi/, route => route.fulfill({
      status: 200, contentType: "application/xml; charset=utf-8", body: guestPubmedXml,
    }));
    await guestPage.route(/api\.openalex\.org|www\.ebi\.ac\.uk\/europepmc|api\.crossref\.org/, route => route.abort());
    await guestPage.goto(`${baseUrl}/search`);
    await waitForReactSearchHydration(guestPage);
    const guestSearchInput = guestPage.getByPlaceholder("e.g. vitamin D supplementation fracture prevention");
    await guestSearchInput.fill("malaria");
    await guestPage.getByRole("button", { name: "Search", exact: true }).click();
    await guestPage.waitForURL(url => url.pathname === "/search" && url.searchParams.get("q") === "malaria", { timeout: 5000 });
    for (const title of guestTitles.slice(0, 4)) {
      await guestPage.getByRole("heading", { name: title, exact: true }).waitFor({ state: "visible", timeout: 20000 });
      const article = guestPage.locator("article").filter({ has: guestPage.getByRole("heading", { name: title, exact: true }) });
      await article.getByRole("button", { name: "Add to temporary comparison", exact: true }).click();
      await article.getByRole("button", { name: "Remove from temporary comparison", exact: true }).waitFor({ state: "visible" });
    }
    await guestPage.getByRole("heading", { name: guestTitles[4], exact: true }).waitFor({ state: "visible", timeout: 20000 });
    const fifthGuestArticle = guestPage.locator("article").filter({ has: guestPage.getByRole("heading", { name: guestTitles[4], exact: true }) });
    assert.equal(await fifthGuestArticle.getByRole("button", { name: "Add to temporary comparison", exact: true }).isDisabled(), true, "a fifth guest study must be blocked when four are already selected");
    await guestPage.getByRole("link", { name: "Compare", exact: true }).click();
    await guestPage.getByRole("heading", { name: "Compare Evidence" }).waitFor();
    const guestCompareCheckboxes = guestPage.getByRole("checkbox");
    await guestCompareCheckboxes.nth(3).waitFor({ state: "visible", timeout: 10000 });
    assert.equal(await guestCompareCheckboxes.count(), 4, "Guest comparison must display exactly four selected temporary source-linked studies");
    await guestPage.getByText(/AI interpretation and statistical pooling remain account-only/).waitFor();
    assert.equal(await guestPage.getByRole("navigation", { name: "Evidence workflow" }).count(), 0, "account-only evidence workflow must not be rendered for guests");

    // A full document reload must reset the module-memory guest comparison.
    await guestPage.reload();
    await guestPage.getByRole("heading", { name: "Compare Evidence" }).waitFor();
    await guestPage.getByText(/Add studies from Search/).waitFor({ state: "visible" });
    assert.equal(await guestPage.getByRole("checkbox").count(), 0, "guest comparison selections must disappear after a full document reload");

    // Restore four selections so the following identity-transition assertion
    // proves that sign-in clears an active guest comparison, not an empty one.
    await guestPage.goto(`${baseUrl}/search?q=malaria`);
    for (const title of guestTitles.slice(0, 4)) {
      const article = guestPage.locator("article").filter({ has: guestPage.getByRole("heading", { name: title, exact: true }) });
      await article.getByRole("button", { name: "Add to temporary comparison", exact: true }).click();
    }
    await guestPage.getByRole("link", { name: "Compare", exact: true }).click();
    await guestPage.getByRole("heading", { name: "Compare Evidence" }).waitFor();
    assert.equal(await guestPage.getByRole("checkbox").count(), 4, "four guest selections must be repopulated before the sign-in cleanup test");
    assert.deepEqual(guestSupabaseRequests, [], "guest Planner, Search, and Compare must not call Supabase Auth or REST endpoints");
    assert.deepEqual(guestServerPostRequests, [], "guest Planner, Search, and Compare must not issue same-origin POST/server-function mutations");
    assert.deepEqual(guestAiRequests, [], "guest Planner, Search, and Compare must not contact AI gateways or model-provider APIs");
    assert.deepEqual(guestWebSocketDiagnostics.filter(entry => entry.category === "ai-provider" || entry.category === "supabase"), [], "guest routes must not open AI-provider or Supabase WebSockets");

    // Keep this document alive through sign-in: clearing must come from the
    // auth identity transition, not from a full reload resetting module memory.
    await guestPage.getByRole("link", { name: "Account", exact: true }).click();
    await signIn(guestPage, userB, { navigateToAuth: false, reloadAfterSignIn: false });
    await guestPage.getByRole("link", { name: "Compare", exact: true }).click();
    await guestPage.getByText(/Add studies from Search/).waitFor({ state: "visible" });
    assert.equal(await guestPage.getByRole("checkbox").count(), 0, "guest comparison selections must be cleared when an account signs in");
    for (const title of guestTitles.slice(0, 4)) {
      assert.equal(await guestPage.getByRole("heading", { name: title, exact: true }).count(), 0, "guest comparison must not leak into the authenticated account");
    }
    assert.deepEqual(guestPageErrors, [], "Guest Planner and Compare journeys must not produce uncaught browser errors");
    await guestContext.close();

    const expired = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: anonKey, Authorization: `Bearer ${createExpiredJwt(userA.id)}` },
    });
    assert.equal(expired.status, 403, "Supabase Auth must reject an expired, correctly signed local JWT with HTTP 403 Forbidden");
    const expiredBody = await expired.text();
    assert.match(expiredBody, /expired|expir/i, "HTTP 403 must explicitly identify token expiration, not merely reject an unrelated malformed credential");

    const anonymous = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const anonymousRows = await anonymous.from("saved_studies").select("id");
    assert.ifError(anonymousRows.error);
    assert.deepEqual(anonymousRows.data, [], "anonymous browser-equivalent client must not read saved references");
    const anonymousProjects = await anonymous.from("research_projects").select("id");
    assert.ifError(anonymousProjects.error);
    assert.deepEqual(anonymousProjects.data, [], "anonymous browser-equivalent client must not read private research projects");

    const uncaughtPageErrors = browserDiagnostics.filter(entry => entry.type === "pageerror");
    assert.deepEqual(uncaughtPageErrors, [], "the browser journey must not produce uncaught page errors");

    await mkdir("e2e-artifacts", { recursive: true });
    await writeFile(
      "e2e-artifacts/browser-e2e-success.json",
      JSON.stringify({
        status: "passed",
        headSha: process.env.GITHUB_SHA ?? null,
        checks: {
          mobileJourney: true,
          authenticatedLoginAndReloadedSession: true,
          twoDistinctPubMedStudyIdentities: 2,
          savedStudiesPersistedAndRestored: 2,
          vancouverClipboardExport: true,
          risExport: true,
          bibtexExport: true,
          comparisonOfBothStudies: true,
          guestPlannerDraftMemoryOnly: true,
          guestPlannerReloadClearedDraft: true,
          guestTemporaryComparisonStudies: 4,
           guestFifthComparisonStudyBlocked: true,
          guestComparisonClearedOnSignIn: true,
          guestAccountOnlyEvidenceWorkflowHidden: true,
          accountASeedRowsBeforeRlsProbe: userARlsFixture.data.length,
          accountBUnfilteredRlsRowsVisible: userBUnfilteredRows.data.length,
          sameBrowserContextAccountSwitch: true,
          supabaseAuthStorageClearedAfterSignOut: authStorageAfterSignOut.length === 0,
          expiredJwtHttpStatus: expired.status,
          expiredJwtReasonVerified: /expired|expir/i.test(expiredBody),
          anonymousSavedStudyRowsVisible: anonymousRows.data.length,
          uncaughtPageErrors: uncaughtPageErrors.length + guestPageErrors.length,
          guestPageErrors,
          guestAiProviderRequests: guestAiRequests.length,
          guestNetworkDiagnostics,
          guestWebSocketDiagnostics,
          guestWorkerDiagnostics,
          guestServiceWorkerDiagnostics,
        },
        browserDiagnostics,
      }, null, 2),
    );

    console.log("PASS: real Chromium browser journey covered live UI routing, PubMed result rendering and source links, separate study identities, authenticated saves and database readback, Vancouver clipboard, RIS and BibTeX downloads, comparison selection, unfiltered account-B RLS isolation, same-context account switch and auth-storage clearing, expired JWT rejection, and anonymous RLS; Guest Planner memory-only behavior, four-study temporary comparison cap, fifth-study rejection, account-only workflow gating, and guest-to-account cleanup.");
    await contextB.close();
  } catch (error) {
    await mkdir("e2e-artifacts", { recursive: true });
    const failurePage = diagnosticPage ?? pageA;
    if (failurePage) await failurePage.screenshot({ path: "e2e-artifacts/failure.png", fullPage: true }).catch(() => undefined);
    const pageState = failurePage ? await failurePage.evaluate(() => ({
      readyState: document.readyState,
      url: location.href,
      inputs: Array.from(document.querySelectorAll("input")).map(input => ({
        type: input.type,
        name: input.name,
        valuePresent: input.value.length > 0,
        valueLength: input.value.length,
        valid: input.checkValidity(),
        willValidate: input.willValidate,
      })),
      buttons: Array.from(document.querySelectorAll("button")).map(button => ({
        text: button.innerText.trim(),
        disabled: button.disabled,
      })),
      alerts: Array.from(document.querySelectorAll('[role="alert"]')).map(node => node.textContent?.trim() ?? ""),
      forms: document.querySelectorAll("form").length,
    })).catch(() => null) : null;
    await (await import("node:fs/promises")).writeFile(
      "e2e-artifacts/browser-diagnostics.json",
      JSON.stringify({ url: failurePage?.url() ?? null, error: error instanceof Error ? error.message : String(error), browserDiagnostics, pageState }, null, 2),
    ).catch(() => undefined);
    console.error("Browser E2E diagnostic snapshot:", JSON.stringify(browserDiagnostics));
    throw error;
  } finally {
    await contextA?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
    for (const id of userIds) {
      const removed = await admin.auth.admin.deleteUser(id);
      if (removed.error) {
        console.error("Could not remove local E2E user:", removed.error.message);
        process.exitCode = 1;
      }
    }
  }
}

await main();
