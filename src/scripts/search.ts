interface PagefindResultData {
  url: string;
  excerpt: string;
  meta: {
    title?: string;
  };
}

interface PagefindResult {
  data: () => Promise<PagefindResultData>;
}

interface PagefindResponse {
  results: PagefindResult[];
}

interface PagefindModule {
  search: (query: string) => Promise<PagefindResponse>;
}

const form = document.querySelector<HTMLFormElement>('#site-search');
const input = document.querySelector<HTMLInputElement>('#search-query');
const statusElement = document.querySelector<HTMLElement>('#search-status');
const list = document.querySelector<HTMLOListElement>('#search-results');

let activeToken = 0;
let pagefindPromise: Promise<PagefindModule> | null = null;

function textExcerpt(source: string): string {
  const template = document.createElement('template');
  template.innerHTML = source;
  return template.content.textContent?.trim() ?? '';
}

function renderResult(result: PagefindResultData): HTMLLIElement {
  const item = document.createElement('li');
  const heading = document.createElement('h3');
  const link = document.createElement('a');
  const excerpt = document.createElement('p');

  link.href = result.url;
  link.textContent = result.meta.title ?? result.url;
  excerpt.textContent = textExcerpt(result.excerpt);
  heading.append(link);
  item.append(heading, excerpt);
  return item;
}

function loadPagefind(): Promise<PagefindModule> {
  if (!pagefindPromise) {
    const pagefindUrl = '/pagefind/pagefind.js';
    pagefindPromise = import(/* @vite-ignore */ pagefindUrl) as Promise<PagefindModule>;
  }
  return pagefindPromise;
}

async function runSearch(query: string): Promise<void> {
  if (!statusElement || !list) return;
  const token = ++activeToken;
  const value = query.trim();

  if (!value) {
    list.replaceChildren();
    statusElement.textContent = 'Enter a keyword to search projects, services, and writing.';
    return;
  }

  statusElement.textContent = `Searching for "${value}"...`;

  try {
    const pagefind = await loadPagefind();
    const response = await pagefind.search(value);
    const resultData = await Promise.all(
      response.results.slice(0, 20).map((result) => result.data()),
    );
    if (token !== activeToken) return;

    list.replaceChildren(...resultData.map(renderResult));
    statusElement.textContent =
      resultData.length === 0
        ? `No results for "${value}".`
        : `${resultData.length} result${resultData.length === 1 ? '' : 's'} for "${value}".`;
  } catch {
    if (token !== activeToken) return;
    pagefindPromise = null;
    list.replaceChildren();
    statusElement.textContent =
      'Search only runs on a built site. Browse Work, Services, or Writing instead.';
  }
}

if (form && input) {
  const initialQuery = new URLSearchParams(window.location.search).get('q') ?? '';
  input.value = initialQuery;
  void runSearch(initialQuery);

  let debounceTimer = 0;
  input.addEventListener('input', () => {
    window.clearTimeout(debounceTimer);
    debounceTimer = window.setTimeout(() => {
      void runSearch(input.value);
    }, 180);
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    window.clearTimeout(debounceTimer);
    const query = input.value.trim();
    const next = new URL(window.location.href);
    if (query) next.searchParams.set('q', query);
    else next.searchParams.delete('q');
    window.history.replaceState({}, '', next);
    void runSearch(query);
  });
}
