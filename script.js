/* ---------- 1. CONFIG ---------- */

const CONFIG = {
    COUNTRY: "us",            
    CHART_SIZE: 50,          
    PAGE_SIZE: 20,           
    HERO_SLIDES: 6,
    HERO_INTERVAL: 7000,     
    CACHE_HOURS: 3,          
    TIMEOUT: 15000,
    MAX_RECENT: 20,           
    MAX_SEARCHES: 6           
};


const CATEGORIES = [
    { id: "top", name: "Trending Now", genre: null, icon: "🔥" },
    { id: "latest", name: "Latest Releases", genre: null, icon: "🆕", sort: "newest" },
    { id: "4401", name: "Action & Adventure", genre: 4401 },
    { id: "4413", name: "Sci-Fi & Fantasy", genre: 4413 },
    { id: "4404", name: "Comedy", genre: 4404 },
    { id: "4406", name: "Drama", genre: 4406 },
    { id: "4416", name: "Thriller", genre: 4416 },
    { id: "4408", name: "Horror", genre: 4408 },
    { id: "4410", name: "Kids & Family", genre: 4410 },
    { id: "4412", name: "Romance", genre: 4412 },
    { id: "4405", name: "Documentary", genre: 4405 },
    { id: "4403", name: "Classics", genre: 4403 }
];

const KEYS = {
    favorites: "cinescope_mylist",
    recent: "cinescope_recent",
    searches: "cinescope_searches",
    theme: "cinescope_theme",
    cache: "cinescope_chart_v1_"
};

// Shown only if a poster is missing (built in – needs no internet)
const PLACEHOLDER = "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600">' +
    '<rect width="400" height="600" fill="#1f1f2a"/>' +
    '<circle cx="200" cy="260" r="58" fill="none" stroke="#3a3a48" stroke-width="6"/>' +
    '<path d="M185 232 L230 260 L185 288 Z" fill="#3a3a48"/>' +
    '<text x="200" y="370" font-family="Arial" font-size="24" fill="#6b6b7d" text-anchor="middle">No Poster</text>' +
    '</svg>'
);


/* ---------- 2. STATE ---------- */

const state = {
    catalog: new Map(),      
    charts: new Map(),
    searchCache: new Map(),   
    favorites: [],
    recent: [],
    searches: [],
    route: { name: "home" },
    list: { type: "", items: [], ranked: false },
    sort: "default",
    page: 1,
    hero: { movies: [], index: 0, timer: null },
    detailId: null,
    searchId: 0,
    suggest: { items: [], index: -1, timer: null, term: "" }
};

const dom = {};
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let toastTimer = null;
let jsonpCount = 0;
let rowObserver = null;
let revealObserver = null;


/* ---------- 3. HELPERS ---------- */

function esc(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function formatRuntime(ms) {
    if (!ms) return "";
    const minutes = Math.round(ms / 60000);
    const h = Math.floor(minutes / 60);
    return h ? `${h}h ${minutes % 60}m` : `${minutes}m`;
}

function formatDate(iso) {
    const date = new Date(iso);
    return iso && !isNaN(date)
        ? date.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })
        : "";
}

// Apple posters come in any size: .../100x100bb.jpg -> .../600x900bb.jpg
function posterUrl(url, width = 400) {
    if (!url) return "";
    return url
        .replace(/^http:\/\//i, "https://")
        .replace(/\/\d+x\d+(bb|cc)?\.(jpg|jpeg|png|webp)$/i, `/${width}x${Math.round(width * 1.5)}bb.$2`);
}

// <img> with HD poster -> smaller poster -> placeholder fallback
function posterImg(movie, width, className = "", extra = "") {
    const hd = posterUrl(movie.poster, width);
    const small = posterUrl(movie.poster, 200);
    return `<img class="${className}" src="${esc(hd || PLACEHOLDER)}"
                 data-fallback="${esc(small !== hd ? small : "")}"
                 alt="${esc(movie.title)} poster" loading="lazy" ${extra}
                 onload="this.classList.add('loaded')" onerror="posterError(this)">`;
}

function posterError(img) {
    if (img.dataset.fallback) {
        img.src = img.dataset.fallback;
        img.dataset.fallback = "";
    } else {
        img.onerror = null;
        img.src = PLACEHOLDER;
    }
}

function showToast(message) {
    dom.toast.textContent = message;
    dom.toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => dom.toast.classList.remove("show"), 2600);
}

function stateHtml(icon, title, text, button = "") {
    return `<div class="state">
                <div class="state-icon">${icon}</div>
                <h3>${esc(title)}</h3>
                <p>${esc(text)}</p>
                ${button}
            </div>`;
}

function categoryById(id) {
    return CATEGORIES.find(c => c.id === String(id));
}

function sortMovies(movies, sort) {
    const list = movies.slice();
    if (sort === "newest") list.sort((a, b) => (b.released || "").localeCompare(a.released || ""));
    if (sort === "oldest") list.sort((a, b) => (a.released || "").localeCompare(b.released || ""));
    if (sort === "title") list.sort((a, b) => a.title.localeCompare(b.title));
    return list;
}

function findMovie(id) {
    return state.catalog.get(id)
        || state.favorites.find(m => m.id === id)
        || state.recent.find(m => m.id === id)
        || null;
}

// Wraps the matching part of a title in <mark> for suggestions
function highlight(text, term) {
    const safe = esc(text);
    const safeTerm = esc(term).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return safeTerm ? safe.replace(new RegExp(`(${safeTerm})`, "ig"), "<mark>$1</mark>") : safe;
}


/* ---------- 4. STORAGE ---------- */

function load(key, fallback) {
    try {
        const value = JSON.parse(localStorage.getItem(key));
        return value ?? fallback;
    } catch (e) {
        return fallback;
    }
}

function save(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch (e) { /* storage full or blocked – app still works */ }
}

function validMovies(list) {
    return Array.isArray(list) ? list.filter(m => m && m.id && m.title) : [];
}


/* ---------- 5. DATA: iTunes API (JSONP, no key) ---------- */


function jsonp(url) {
    return new Promise((resolve, reject) => {
        const name = `cineScopeCb${Date.now()}${jsonpCount++}`;
        const script = document.createElement("script");
        const timer = setTimeout(() => finish(new Error("timeout")), CONFIG.TIMEOUT);

        function finish(error, data) {
            clearTimeout(timer);
            delete window[name];
            script.remove();
            error ? reject(error) : resolve(data);
        }

        window[name] = data => finish(null, data);
        script.onerror = () => finish(new Error("network"));
        script.src = `${url}${url.includes("?") ? "&" : "?"}callback=${name}`;
        document.body.appendChild(script);
    });
}

// Converts an iTunes lookup/search result into a simple movie object
function normalizeMovie(item) {
    return {
        id: String(item.trackId),
        title: item.trackName || "Untitled",
        year: (item.releaseDate || "").slice(0, 4),
        released: item.releaseDate || "",
        genre: item.primaryGenreName || "",
        rating: item.contentAdvisoryRating || "",
        runtime: item.trackTimeMillis || 0,
        director: item.artistName || "",
        plot: item.longDescription || item.shortDescription || "",
        poster: item.artworkUrl100 || item.artworkUrl60 || "",
        trailer: item.previewUrl || "",
        link: item.trackViewUrl || ""
    };
}

// Backup: builds a movie from the chart (RSS) data if lookup misses it
function movieFromChartEntry(entry) {
    const images = entry["im:image"] || [];
    const links = [].concat(entry.link || []);
    const preview = links.find(l => l.attributes && l.attributes["im:assetType"] === "preview");
    const page = links.find(l => l.attributes && l.attributes.rel === "alternate");
    const released = (entry["im:releaseDate"] && entry["im:releaseDate"].label) || "";
    return {
        id: entry.id.attributes["im:id"],
        title: entry["im:name"].label,
        year: released.slice(0, 4),
        released,
        genre: entry.category ? entry.category.attributes.label : "",
        rating: "",
        runtime: 0,
        director: entry["im:artist"] ? entry["im:artist"].label : "",
        plot: entry.summary ? entry.summary.label : "",
        poster: images.length ? images[images.length - 1].label : "",
        trailer: preview ? preview.attributes.href : "",
        link: page ? page.attributes.href : ""
    };
}

function saveToCatalog(movies) {
    movies.forEach(movie => state.catalog.set(movie.id, movie));
}

function readChartCache(key) {
    const saved = load(KEYS.cache + key, null);
    if (saved && Date.now() - saved.time < CONFIG.CACHE_HOURS * 3600000 && validMovies(saved.movies).length) {
        return saved.movies;
    }
    return null;
}

// Loads one Apple Top Movies chart (overall or by genre)
async function getChart(genre) {
    const key = genre ? String(genre) : "all";

    if (state.charts.has(key)) {
        return state.charts.get(key).map(id => state.catalog.get(id));
    }

    let movies = readChartCache(key);

    if (!movies) {
        const feedUrl = `https://itunes.apple.com/${CONFIG.COUNTRY}/rss/topmovies/limit=${CONFIG.CHART_SIZE}` +
            `${genre ? `/genre=${genre}` : ""}/json`;
        const feed = await jsonp(feedUrl);
        const entries = [].concat((feed.feed && feed.feed.entry) || []);
        if (!entries.length) throw new Error("empty chart");

        const ids = entries.map(e => e.id.attributes["im:id"]);
        let details = new Map();

        try {
            const lookup = await jsonp(`https://itunes.apple.com/lookup?id=${ids.join(",")}&country=${CONFIG.COUNTRY}`);
            (lookup.results || []).forEach(item => {
                if (item.trackId) details.set(String(item.trackId), normalizeMovie(item));
            });
        } catch (e) {
            details = new Map(); // use chart data only
        }

        movies = entries.map(entry => {
            const fromChart = movieFromChartEntry(entry);
            return details.get(fromChart.id) || fromChart;
        });
        save(KEYS.cache + key, { time: Date.now(), movies });
    }

    saveToCatalog(movies);
    state.charts.set(key, movies.map(m => m.id));
    return movies;
}

async function getCategoryMovies(category) {
    const movies = await getChart(category.genre);
    return category.sort ? sortMovies(movies, category.sort) : movies;
}

// Apple search, movies only (results are remembered per term)
async function apiSearch(term) {
    const key = term.toLowerCase();
    if (state.searchCache.has(key)) return state.searchCache.get(key);

    const data = await jsonp(`https://itunes.apple.com/search?term=${encodeURIComponent(term)}&limit=200&country=${CONFIG.COUNTRY}`);
    const movies = (data.results || [])
        .filter(item => item.kind === "feature-movie" && item.trackId)
        .map(normalizeMovie);

    saveToCatalog(movies);
    state.searchCache.set(key, movies);
    return movies;
}

// How well a movie matches the search text (0 = no match)
function matchScore(movie, query, words) {
    const title = movie.title.toLowerCase();
    if (title === query) return 100;
    if (title.startsWith(query)) return 90;
    if (title.includes(query)) return 80;
    if (words.every(w => title.includes(w))) return 70;
    if (movie.director.toLowerCase().includes(query)) return 50;
    if (words.some(w => w.length > 2 && title.includes(w))) return 30;
    return 0;
}

function rankResults(term, apiMovies) {
    const query = term.toLowerCase();
    const words = query.split(/\s+/).filter(Boolean);
    const seen = new Set();
    const results = [];

    [...apiMovies, ...state.catalog.values()].forEach((movie, index) => {
        if (seen.has(movie.id)) return;
        seen.add(movie.id);
        const fromApi = index < apiMovies.length;
        const score = matchScore(movie, query, words);
        if (score > 0 || fromApi) results.push({ movie, score: score + (fromApi ? 5 : 0), index });
    });

    return results.sort((a, b) => b.score - a.score || a.index - b.index).map(r => r.movie);
}

// Search: Apple search + every movie already loaded on the page
async function searchMovies(term) {
    let apiMovies = [];
    try {
        apiMovies = await apiSearch(term);
    } catch (e) {
        if (!state.catalog.size) throw e;
    }
    return rankResults(term, apiMovies);
}

async function getMovie(id) {
    const known = findMovie(id);
    if (known) return known;
    const data = await jsonp(`https://itunes.apple.com/lookup?id=${encodeURIComponent(id)}&country=${CONFIG.COUNTRY}`);
    const item = (data.results || [])[0];
    if (!item) throw new Error("not found");
    const movie = normalizeMovie(item);
    saveToCatalog([movie]);
    return movie;
}


/* ---------- 6. MOVIE CARDS ---------- */

function cardHtml(movie, index = 0, rank = 0) {
    const fav = isFavorite(movie.id);
    const id = esc(movie.id);
    const meta = [movie.year, movie.genre].filter(Boolean).join(" · ");
    return `
        <article class="card" style="animation-delay:${Math.min(index, 10) * 0.03}s">
            <div class="card-poster" data-action="details" data-id="${id}" title="${esc(movie.title)}">
                ${posterImg(movie, 400)}
                ${movie.rating ? `<span class="card-badge">${esc(movie.rating)}</span>` : ""}
                ${rank ? `<span class="card-rank ${rank <= 10 ? "top" : ""}">#${rank}</span>` : ""}
                <div class="card-overlay"><span>▶</span></div>
            </div>
            <button type="button" class="card-fav ${fav ? "active" : ""}" data-action="fav" data-fav-id="${id}"
                    title="${fav ? "Remove from My List" : "Add to My List"}"
                    aria-label="${fav ? "Remove from My List" : "Add to My List"}">${fav ? "♥" : "♡"}</button>
            <div class="card-body">
                <h3 class="card-title" data-action="details" data-id="${id}">${esc(movie.title)}</h3>
                <p class="card-meta">${esc(meta)}</p>
            </div>
        </article>`;
}

function top10Html(movie, rank) {
    return `<div class="top10-item" style="animation-delay:${rank * 0.05}s">
                <span class="top10-num" aria-hidden="true">${rank}</span>
                ${cardHtml(movie)}
            </div>`;
}

function skeletonCards(count) {
    return Array.from({ length: count }, () =>
        `<div class="sk-card"><div class="sk sk-poster"></div><div class="sk sk-line w80"></div><div class="sk sk-line w40"></div></div>`
    ).join("");
}


/* ---------- 7. HERO, TOP 10 & ROWS ---------- */

function renderHero(movies) {
    const picks = movies.filter(m => m.poster && m.plot).slice(0, CONFIG.HERO_SLIDES);
    state.hero.movies = picks;
    state.hero.index = 0;

    if (!picks.length) {
        renderHeroMessage("Discover your next favorite movie", "Trending charts, latest releases, trailers and more.");
        return;
    }

    dom.heroSlides.innerHTML = picks.map((movie, i) => {
        const fav = isFavorite(movie.id);
        const rank = (state.charts.get("all") || []).indexOf(movie.id) + 1;
        return `
        <div class="hero-slide ${i === 0 ? "active" : ""}" data-index="${i}">
            <div class="hero-bg" style="background-image:url('${esc(posterUrl(movie.poster, 600))}')"></div>
            <div class="hero-inner">
                <div class="hero-content">
                    ${posterImg(movie, 600, "hero-poster", `data-action="details" data-id="${esc(movie.id)}"`)}
                    <div class="hero-text">
                        <p class="hero-rank">${rank ? `<b>#${rank}</b> ` : ""}Trending this week</p>
                        <h2 class="hero-title">${esc(movie.title)}</h2>
                        <div class="meta">
                            ${movie.year ? `<span>${esc(movie.year)}</span>` : ""}
                            ${movie.rating ? `<span class="tag">${esc(movie.rating)}</span>` : ""}
                            ${movie.runtime ? `<span>${formatRuntime(movie.runtime)}</span>` : ""}
                            ${movie.genre ? `<span>${esc(movie.genre)}</span>` : ""}
                        </div>
                        <p class="hero-plot">${esc(movie.plot)}</p>
                        <div class="hero-actions">
                            ${movie.trailer ? `<button type="button" class="btn btn-light btn-lg" data-action="trailer" data-id="${esc(movie.id)}">▶ Play Trailer</button>` : ""}
                            <button type="button" class="btn btn-glass btn-lg" data-action="details" data-id="${esc(movie.id)}">ⓘ More Info</button>
                            <button type="button" class="btn btn-glass btn-lg ${fav ? "active" : ""}" data-action="fav" data-fav-id="${esc(movie.id)}">${fav ? "♥ In My List" : "＋ My List"}</button>
                        </div>
                    </div>
                </div>
            </div>
        </div>`;
    }).join("");

    dom.heroDots.innerHTML = picks.map((m, i) =>
        `<button type="button" class="hero-dot ${i === 0 ? "active" : ""}" data-action="hero-go" data-index="${i}" aria-label="Show ${esc(m.title)}"></button>`
    ).join("");

    startHeroTimer();
}

function renderHeroMessage(title, text, button = "") {
    clearInterval(state.hero.timer);
    state.hero.movies = [];
    dom.heroSlides.innerHTML = `
        <div class="hero-slide active"><div class="hero-inner"><div class="hero-text">
            <h1 class="hero-title">${esc(title)}</h1>
            <p class="hero-plot">${esc(text)}</p>
            ${button ? `<div class="hero-actions">${button}</div>` : ""}
        </div></div></div>`;
    dom.heroDots.innerHTML = "";
    dom.heroProgress.classList.remove("run");
}

function showHeroSlide(index) {
    const total = state.hero.movies.length;
    if (!total) return;
    state.hero.index = (index + total) % total;
    dom.heroSlides.querySelectorAll(".hero-slide").forEach((slide, i) =>
        slide.classList.toggle("active", i === state.hero.index));
    dom.heroDots.querySelectorAll(".hero-dot").forEach((dot, i) =>
        dot.classList.toggle("active", i === state.hero.index));
}

function restartHeroProgress() {
    const bar = dom.heroProgress;
    bar.classList.remove("run");
    void bar.offsetWidth; // restart CSS animation
    bar.style.animationDuration = `${CONFIG.HERO_INTERVAL}ms`;
    bar.classList.add("run");
}

function startHeroTimer() {
    clearInterval(state.hero.timer);
    if (state.hero.movies.length < 2) return;
    restartHeroProgress();
    state.hero.timer = setInterval(() => {
        if (state.route.name === "home" && !document.hidden && !dom.modal.classList.contains("open")) {
            showHeroSlide(state.hero.index + 1);
        }
        restartHeroProgress();
    }, CONFIG.HERO_INTERVAL);
}

function renderTop10(movies) {
    dom.top10Track.innerHTML = movies.slice(0, 10).map((movie, i) => top10Html(movie, i + 1)).join("");
}

function renderChips(container, activeId = "", withSurprise = false) {
    container.innerHTML =
        (withSurprise ? `<button type="button" class="chip surprise" data-action="surprise">🎲 Surprise me</button>` : "") +
        CATEGORIES.map(cat =>
            `<a class="chip ${cat.id === activeId ? "active" : ""}" href="#/browse/${cat.id}">${cat.icon ? cat.icon + " " : ""}${esc(cat.name)}</a>`
        ).join("");
}

function buildRows() {
    dom.rows.innerHTML = CATEGORIES.slice(1).map(cat => `
        <section class="row reveal" data-cat="${cat.id}">
            <div class="row-head container">
                <h2>${cat.icon ? cat.icon + " " : ""}${esc(cat.name)}</h2>
                <a class="see-all" href="#/browse/${cat.id}">See all ›</a>
            </div>
            <div class="row-body">
                <button type="button" class="row-arrow left" data-action="row-left" aria-label="Scroll left">‹</button>
                <div class="row-track">${skeletonCards(8)}</div>
                <button type="button" class="row-arrow right" data-action="row-right" aria-label="Scroll right">›</button>
            </div>
        </section>`).join("");

    // Load each row only when it is about to appear on screen
    rowObserver = new IntersectionObserver(entries => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                rowObserver.unobserve(entry.target);
                loadRow(entry.target);
            }
        });
    }, { rootMargin: "400px 0px" });

    dom.rows.querySelectorAll(".row").forEach(row => rowObserver.observe(row));
}

async function loadRow(row) {
    const category = categoryById(row.dataset.cat);
    const track = row.querySelector(".row-track");
    track.innerHTML = skeletonCards(8);

    try {
        const movies = await getCategoryMovies(category);
        const ranked = !category.sort;
        track.innerHTML = movies.slice(0, 20)
            .map((movie, i) => cardHtml(movie, i, ranked ? i + 1 : 0))
            .join("");
    } catch (e) {
        track.innerHTML = `<div class="row-message">Couldn't load this section.
            <button type="button" class="btn btn-ghost" data-action="retry-row">Try again</button></div>`;
    }
}

function scrollRow(button, direction) {
    const track = button.parentElement.querySelector(".row-track");
    track.scrollBy({ left: direction * track.clientWidth * 0.85, behavior: "smooth" });
}

async function loadHome() {
    dom.top10Track.innerHTML = skeletonCards(10);
    try {
        const movies = await getChart(null);
        renderHero(movies);
        renderTop10(movies);
        renderPicked();
    } catch (e) {
        renderHeroMessage("Couldn't load movies", "Please check your internet connection and try again.",
            `<button type="button" class="btn btn-primary btn-lg" data-action="reload">Try again</button>`);
        dom.top10Track.innerHTML = `<div class="row-message">Couldn't load the Top 10.</div>`;
    }
    hideIntro();
}


/* ---------- 8. LIST VIEW (browse / search / favorites) ---------- */

function setSortOptions(type) {
    const first = { browse: "Top ranked", search: "Best match", favorites: "Recently added" }[type];
    dom.sortSelect.options[0].textContent = first;
    dom.sortSelect.value = state.sort;
}

function showListLoading(title) {
    dom.listTitle.textContent = title;
    dom.listSub.textContent = "Loading movies…";
    dom.grid.innerHTML = skeletonCards(CONFIG.PAGE_SIZE);
    dom.pagination.classList.add("hidden");
    dom.pageInfo.textContent = "";
    dom.clearFavBtn.classList.add("hidden");
}

async function openBrowse(catId) {
    const category = categoryById(catId) || CATEGORIES[0];
    state.list = { type: "browse", items: [], ranked: !category.sort };
    state.sort = "default";
    state.page = 1;
    setSortOptions("browse");
    renderChips(dom.listChips, category.id);
    showListLoading(category.name);

    try {
        const movies = await getCategoryMovies(category);
        if (state.route.name !== "browse" || state.route.id !== catId) return;
        state.list.items = movies;
        renderList();
    } catch (e) {
        dom.listSub.textContent = "";
        dom.grid.innerHTML = stateHtml("📡", "Couldn't load movies",
            "Please check your internet connection and try again.",
            `<button type="button" class="btn btn-primary" data-action="reload">Try again</button>`);
    }
}

async function openSearch(term) {
    const myId = ++state.searchId;
    state.list = { type: "search", items: [], ranked: false };
    state.sort = "default";
    state.page = 1;
    setSortOptions("search");
    renderChips(dom.listChips);
    dom.searchInput.value = term;
    addRecentSearch(term);
    showListLoading(`Results for “${term}”`);

    try {
        const movies = await searchMovies(term);
        if (myId !== state.searchId) return;
        state.list.items = movies;

        if (!movies.length) {
            dom.listSub.textContent = "0 movies";
            dom.grid.innerHTML = stateHtml("🔍", "No movies found",
                `We couldn't find movies matching “${term}”. Try another title, or let us pick one for you.`,
                `<button type="button" class="btn btn-primary" data-action="surprise">🎲 Surprise me</button>`);
            return;
        }
        renderList();
    } catch (e) {
        if (myId !== state.searchId) return;
        dom.listSub.textContent = "";
        dom.grid.innerHTML = stateHtml("📡", "Search is not available right now",
            "Please check your internet connection and try again.",
            `<button type="button" class="btn btn-primary" data-action="reload">Try again</button>`);
    }
}

function openFavorites() {
    state.list = { type: "favorites", items: state.favorites, ranked: false };
    state.sort = "default";
    state.page = 1;
    setSortOptions("favorites");
    renderChips(dom.listChips);
    dom.listTitle.textContent = "My List";
    renderList();
}

function renderList() {
    const { type, ranked } = state.list;
    const items = type === "favorites" ? state.favorites : state.list.items;
    const sorted = state.sort === "default" ? items : sortMovies(items, state.sort);
    const total = sorted.length;
    const pages = Math.max(1, Math.ceil(total / CONFIG.PAGE_SIZE));
    state.page = Math.min(Math.max(1, state.page), pages);

    dom.clearFavBtn.classList.toggle("hidden", type !== "favorites" || !total);
    dom.listSub.textContent = type === "favorites"
        ? (total ? `${total} saved movie${total === 1 ? "" : "s"}` : "")
        : `${total} movie${total === 1 ? "" : "s"}`;

    if (type === "favorites" && !total) {
        dom.grid.innerHTML = stateHtml("🎞️", "Your list is empty",
            "Tap the ♡ on any movie to save it here. Your list stays saved in this browser.",
            `<a class="btn btn-primary" href="#/">Browse movies</a>`);
        dom.pagination.classList.add("hidden");
        dom.pageInfo.textContent = "";
        return;
    }

    const start = (state.page - 1) * CONFIG.PAGE_SIZE;
    const showRank = ranked && state.sort === "default";
    dom.grid.innerHTML = sorted.slice(start, start + CONFIG.PAGE_SIZE)
        .map((movie, i) => cardHtml(movie, i, showRank ? start + i + 1 : 0))
        .join("");

    renderPagination(total, pages);
}

function pageList(current, total) {
    const pages = new Set([1, total, current - 1, current, current + 1]);
    const sorted = [...pages].filter(p => p >= 1 && p <= total).sort((a, b) => a - b);
    const out = [];
    sorted.forEach((p, i) => {
        if (i && p - sorted[i - 1] > 1) out.push("…");
        out.push(p);
    });
    return out;
}

function renderPagination(total, pages) {
    const from = (state.page - 1) * CONFIG.PAGE_SIZE + 1;
    const to = Math.min(state.page * CONFIG.PAGE_SIZE, total);
    dom.pageInfo.textContent = total ? `Showing ${from}–${to} of ${total} · Page ${state.page} of ${pages}` : "";

    if (pages <= 1) {
        dom.pagination.classList.add("hidden");
        return;
    }

    dom.pagination.classList.remove("hidden");
    dom.prevBtn.disabled = state.page <= 1;
    dom.nextBtn.disabled = state.page >= pages;
    dom.pageNumbers.innerHTML = pageList(state.page, pages).map(p =>
        p === "…" ? `<span class="page-dots">…</span>`
            : `<button type="button" class="page-num ${p === state.page ? "active" : ""}" data-page="${p}">${p}</button>`
    ).join("");
}

function goToPage(page) {
    state.page = page;
    renderList();
    window.scrollTo({ top: 0, behavior: "smooth" });
}


/* ---------- 9. FAVORITES (My List) ---------- */

function isFavorite(id) {
    return state.favorites.some(m => m.id === id);
}

function toggleFavorite(id, button) {
    const movie = findMovie(id);
    if (!movie) return;

    if (isFavorite(id)) {
        state.favorites = state.favorites.filter(m => m.id !== id);
        showToast(`Removed “${movie.title}” from My List`);
    } else {
        state.favorites.unshift({ ...movie });
        showToast(`Added “${movie.title}” to My List ♥`);
    }

    save(KEYS.favorites, state.favorites);
    updateFavBadge(true);
    syncFavButtons(id);
    if (button) {
        button.classList.remove("pop");
        void button.offsetWidth;
        button.classList.add("pop");
    }
    if (state.route.name === "favorites") renderList();
    renderPicked();
}

function syncFavButtons(id) {
    const fav = isFavorite(id);
    document.querySelectorAll(`[data-fav-id="${CSS.escape(id)}"]`).forEach(btn => {
        btn.classList.toggle("active", fav);
        if (btn.classList.contains("card-fav")) {
            btn.textContent = fav ? "♥" : "♡";
            btn.title = fav ? "Remove from My List" : "Add to My List";
            btn.setAttribute("aria-label", btn.title);
        } else {
            btn.textContent = fav ? "♥ In My List" : "＋ My List";
        }
    });
}

function updateFavBadge(animate = false) {
    dom.favCount.textContent = state.favorites.length;
    if (animate) {
        dom.favCount.classList.remove("bump");
        void dom.favCount.offsetWidth;
        dom.favCount.classList.add("bump");
    }
}

function clearFavorites() {
    if (!state.favorites.length || !confirm(`Remove all ${state.favorites.length} movies from My List?`)) return;
    const ids = state.favorites.map(m => m.id);
    state.favorites = [];
    save(KEYS.favorites, state.favorites);
    updateFavBadge(true);
    ids.forEach(syncFavButtons);
    renderList();
    renderPicked();
    showToast("My List cleared");
}


/* ---------- 10. RECENTLY VIEWED & PICKED FOR YOU ---------- */

function addRecent(movie) {
    state.recent = [movie, ...state.recent.filter(m => m.id !== movie.id)].slice(0, CONFIG.MAX_RECENT);
    save(KEYS.recent, state.recent);
    renderRecentRow();
}

function renderRecentRow() {
    const has = state.recent.length > 0;
    dom.recentRow.classList.toggle("hidden", !has);
    if (has) dom.recentTrack.innerHTML = state.recent.map((m, i) => cardHtml(m, i)).join("");
}

function clearRecent() {
    state.recent = [];
    save(KEYS.recent, state.recent);
    renderRecentRow();
    renderPicked();
    showToast("Viewing history cleared");
}

// Finds your favourite genre from My List + history and shows that chart
async function renderPicked() {
    const counts = {};
    [...state.favorites, ...state.recent].forEach(m => {
        if (m.genre) counts[m.genre] = (counts[m.genre] || 0) + 1;
    });

    const topGenre = Object.keys(counts)
        .sort((a, b) => counts[b] - counts[a])
        .find(name => CATEGORIES.some(c => c.genre && c.name === name));

    if (!topGenre) {
        dom.pickedRow.classList.add("hidden");
        return;
    }

    const category = CATEGORIES.find(c => c.name === topGenre);
    try {
        const seen = new Set([...state.favorites, ...state.recent].map(m => m.id));
        const movies = (await getCategoryMovies(category)).filter(m => !seen.has(m.id)).slice(0, 20);
        if (!movies.length) throw new Error("nothing new");
        dom.pickedTitle.textContent = `✨ Because you like ${topGenre}`;
        dom.pickedLink.href = `#/browse/${category.id}`;
        dom.pickedTrack.innerHTML = movies.map((m, i) => cardHtml(m, i)).join("");
        dom.pickedRow.classList.remove("hidden");
    } catch (e) {
        dom.pickedRow.classList.add("hidden");
    }
}


/* ---------- 11. MOVIE DETAILS, TRAILER & SHARE ---------- */

async function openDetails(id, options = {}) {
    state.detailId = id;
    dom.modalContent.innerHTML = `<div class="loader" aria-label="Loading"></div>`;
    dom.modal.classList.add("open");
    document.body.classList.add("no-scroll");
    closeSuggest();

    try {
        const movie = await getMovie(id);
        if (state.detailId !== id) return;
        renderDetails(movie, options);
        addRecent(movie);
        if (options.play) playDetailsTrailer();
    } catch (e) {
        if (state.detailId !== id) return;
        dom.modalContent.innerHTML = stateHtml("⚠️", "Could not load this movie",
            "Please check your internet connection and try again.",
            `<button type="button" class="btn btn-primary" data-action="details" data-id="${esc(id)}">Try again</button>`);
    }
}

function renderDetails(movie, options = {}) {
    const fav = isFavorite(movie.id);
    const chartRank = (state.charts.get("all") || []).indexOf(movie.id) + 1;
    const trailerSearch = encodeURIComponent(`${movie.title} ${movie.year} official trailer`);

    const info = [
        ["Director", movie.director],
        ["Genre", movie.genre],
        ["Release date", formatDate(movie.released)],
        ["Runtime", formatRuntime(movie.runtime)],
        ["Age rating", movie.rating]
    ].filter(([, v]) => v)
        .map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("");

    const similar = [...state.catalog.values()]
        .filter(m => m.id !== movie.id && m.genre && m.genre === movie.genre)
        .slice(0, 15);

    dom.modalContent.innerHTML = `
        <div class="details">
            <div class="details-bg" style="background-image:url('${esc(posterUrl(movie.poster, 400))}')"></div>
            <div class="details-main">
                ${posterImg(movie, 800, "details-poster loaded")}
                <div class="details-info">
                    ${options.surprise ? `<span class="pick-label">🎲 Tonight's surprise pick</span>` : ""}
                    <h2>${esc(movie.title)}</h2>
                    <div class="meta">
                        ${chartRank ? `<span class="rank-pill">★ #${chartRank} Trending</span>` : ""}
                        ${movie.year ? `<span>${esc(movie.year)}</span>` : ""}
                        ${movie.rating ? `<span class="tag">${esc(movie.rating)}</span>` : ""}
                        ${movie.runtime ? `<span>${formatRuntime(movie.runtime)}</span>` : ""}
                        ${movie.genre ? `<span class="genre">${esc(movie.genre)}</span>` : ""}
                    </div>
                    <p class="plot">${movie.plot ? esc(movie.plot) : "No description is available for this movie."}</p>
                    ${info ? `<dl class="info-grid">${info}</dl>` : ""}
                    <div class="details-actions">
                        ${movie.trailer
                            ? `<button type="button" class="btn btn-primary" data-action="play-trailer">▶ Play Trailer</button>`
                            : `<a class="btn btn-primary" href="https://www.youtube.com/results?search_query=${trailerSearch}" target="_blank" rel="noopener">▶ Find Trailer</a>`}
                        <button type="button" class="btn btn-ghost ${fav ? "active" : ""}" data-action="fav" data-fav-id="${esc(movie.id)}">${fav ? "♥ In My List" : "＋ My List"}</button>
                        <button type="button" class="btn btn-ghost" data-action="share" data-id="${esc(movie.id)}">↗ Share</button>
                        ${options.surprise ? `<button type="button" class="btn btn-ghost" data-action="surprise">🎲 Another pick</button>` : ""}
                        ${movie.link ? `<a class="btn btn-ghost" href="${esc(movie.link)}" target="_blank" rel="noopener">Apple TV ↗</a>` : ""}
                    </div>
                    <div id="trailerBox"></div>
                </div>
            </div>
            ${similar.length ? `
            <div class="similar">
                <h3>More like this</h3>
                <div class="similar-track">${similar.map((m, i) => cardHtml(m, i)).join("")}</div>
            </div>` : ""}
        </div>`;

    dom.modal.querySelector(".modal-box").scrollTop = 0;
}

function playDetailsTrailer() {
    const movie = findMovie(state.detailId);
    const box = document.getElementById("trailerBox");
    if (!movie || !movie.trailer || !box) return;

    if (!box.querySelector("video")) {
        box.innerHTML = `
            <div class="trailer">
                <video controls playsinline preload="metadata">
                    <source src="${esc(movie.trailer)}">
                    Your browser cannot play this trailer.
                </video>
            </div>`;
    }
    const video = box.querySelector("video");
    box.scrollIntoView({ behavior: "smooth", block: "nearest" });
    video.play().catch(() => { /* autoplay blocked – the user can press play */ });
}

function closeDetails() {
    if (!dom.modal.classList.contains("open")) return;
    const video = dom.modalContent.querySelector("video");
    if (video) video.pause();
    dom.modal.classList.remove("open");
    document.body.classList.remove("no-scroll");
    state.detailId = null;

    // A shared link (#/movie/123) goes back to the home page when closed
    if (state.route.name === "movie") {
        history.replaceState(null, "", "#/");
        state.route = { name: "home" };
    }
}

// Shares a link that opens this exact movie
async function shareMovie(id) {
    const movie = findMovie(id);
    if (!movie) return;
    const url = `${location.href.split("#")[0]}#/movie/${id}`;

    if (navigator.share) {
        try {
            await navigator.share({ title: movie.title, text: `Watch the trailer of ${movie.title} on CineScope`, url });
            return;
        } catch (e) {
            if (e.name === "AbortError") return;
        }
    }

    try {
        await navigator.clipboard.writeText(url);
    } catch (e) {
        const box = document.createElement("textarea");
        box.value = url;
        document.body.appendChild(box);
        box.select();
        document.execCommand("copy");
        box.remove();
    }
    showToast("🔗 Link copied – paste it anywhere to share");
}


/* ---------- 12. SMART SEARCH (suggestions + voice) ---------- */

function addRecentSearch(term) {
    state.searches = [term, ...state.searches.filter(t => t.toLowerCase() !== term.toLowerCase())]
        .slice(0, CONFIG.MAX_SEARCHES);
    save(KEYS.searches, state.searches);
}

function openSuggest(html) {
    dom.suggestBox.innerHTML = html;
    dom.suggestBox.classList.remove("hidden");
    dom.searchInput.setAttribute("aria-expanded", "true");
    state.suggest.index = -1;
}

function closeSuggest() {
    dom.suggestBox.classList.add("hidden");
    dom.searchInput.setAttribute("aria-expanded", "false");
    clearTimeout(state.suggest.timer);
    state.suggest.index = -1;
}

function showRecentSearches() {
    if (!state.searches.length) {
        closeSuggest();
        return;
    }
    openSuggest(`
        <div class="suggest-head">Recent searches <button type="button" class="link-btn" data-action="clear-searches">Clear</button></div>
        ${state.searches.map(term => `
            <div class="suggest-recent">
                <button type="button" class="suggest-item" data-action="run-search" data-term="${esc(term)}">🕘 ${esc(term)}</button>
                <button type="button" class="suggest-remove" data-action="remove-search" data-term="${esc(term)}" aria-label="Remove ${esc(term)}">✕</button>
            </div>`).join("")}`);
}

function renderSuggestions(term, movies, loading = false) {
    const items = movies.slice(0, 6);
    state.suggest.items = items;

    const list = items.map(m => `
        <button type="button" class="suggest-item" data-action="details" data-id="${esc(m.id)}" role="option">
            <img src="${esc(posterUrl(m.poster, 100) || PLACEHOLDER)}" alt="" onerror="this.onerror=null;this.src=PLACEHOLDER">
            <span class="s-text">
                <strong>${highlight(m.title, term)}</strong>
                <small>${esc([m.year, m.genre].filter(Boolean).join(" · "))}</small>
            </span>
        </button>`).join("");

    openSuggest(`
        <div class="suggest-head">${loading ? "Searching…" : "Movies"}</div>
        ${list || (loading ? "" : `<div class="suggest-empty">No quick matches – press Enter to search everything.</div>`)}
        <button type="button" class="suggest-item suggest-all" data-action="run-search" data-term="${esc(term)}">🔍 See all results for “${esc(term)}”</button>`);
}

function handleSearchInput() {
    const term = dom.searchInput.value.trim();
    state.suggest.term = term;
    clearTimeout(state.suggest.timer);

    if (term.length < 2) {
        showRecentSearches();
        return;
    }

    // 1) Instant results from movies already loaded
    const local = rankResults(term, []).slice(0, 6);
    const needApi = term.length >= 3 && !state.searchCache.has(term.toLowerCase());
    renderSuggestions(term, local, needApi);

    // 2) Apple search after the user stops typing for a moment
    if (term.length >= 3) {
        state.suggest.timer = setTimeout(async () => {
            try {
                const apiMovies = await apiSearch(term);
                if (state.suggest.term !== term || document.activeElement !== dom.searchInput) return;
                renderSuggestions(term, rankResults(term, apiMovies));
            } catch (e) {
                if (state.suggest.term === term) renderSuggestions(term, local);
            }
        }, 450);
    }
}

function moveSuggestion(step) {
    const items = [...dom.suggestBox.querySelectorAll(".suggest-item")];
    if (!items.length) return;
    state.suggest.index = (state.suggest.index + step + items.length) % items.length;
    items.forEach((item, i) => item.classList.toggle("active", i === state.suggest.index));
    items[state.suggest.index].scrollIntoView({ block: "nearest" });
}

function runSearch(term) {
    const text = term.trim();
    if (!text) {
        showToast("Type a movie name to search");
        dom.searchInput.focus();
        return;
    }
    closeSuggest();
    dom.searchInput.blur();
    const target = `#/search/${encodeURIComponent(text)}`;
    if (location.hash === target) handleRoute();
    else location.hash = target;
}

function setupVoiceSearch() {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) return; // browser has no voice search – button stays hidden

    dom.micBtn.classList.remove("hidden");
    const recognizer = new Recognition();
    recognizer.lang = "en-IN";
    recognizer.interimResults = false;
    recognizer.maxAlternatives = 1;
    let listening = false;

    recognizer.onresult = event => {
        const text = event.results[0][0].transcript.replace(/[.?!]$/, "");
        dom.searchInput.value = text;
        runSearch(text);
    };
    recognizer.onerror = event => {
        const blocked = event.error === "not-allowed" || event.error === "service-not-allowed";
        showToast(blocked ? "Please allow the microphone to use voice search" : "Didn't catch that – try again");
    };
    recognizer.onend = () => {
        listening = false;
        dom.micBtn.classList.remove("listening");
    };

    dom.micBtn.addEventListener("click", () => {
        if (listening) {
            recognizer.stop();
            return;
        }
        try {
            recognizer.start();
            listening = true;
            dom.micBtn.classList.add("listening");
            showToast("🎤 Listening… say a movie name");
        } catch (e) {
            showToast("Voice search is not available right now");
        }
    });
}


/* ---------- 13. THEMES & SURPRISE ME ---------- */

function applyTheme(theme, announce = false) {
    const valid = ["dark", "light", "midnight"].includes(theme) ? theme : "dark";
    document.documentElement.dataset.theme = valid;
    save(KEYS.theme, valid);
    dom.themeMenu.querySelectorAll("[data-theme]").forEach(btn =>
        btn.classList.toggle("active", btn.dataset.theme === valid));
    const metaColor = { dark: "#08080c", light: "#f3f3f7", midnight: "#060b17" }[valid];
    document.querySelector('meta[name="theme-color"]').setAttribute("content", metaColor);
    if (announce) showToast(`🎨 ${valid.charAt(0).toUpperCase() + valid.slice(1)} theme on`);
}

function toggleThemeMenu(force) {
    const open = typeof force === "boolean" ? force : !dom.themeMenu.classList.contains("open");
    dom.themeMenu.classList.toggle("open", open);
    dom.themeBtn.setAttribute("aria-expanded", String(open));
}

async function surprise(button) {
    if (button && button.classList.contains("icon-btn")) {
        button.classList.remove("spin");
        void button.offsetWidth;
        button.classList.add("spin");
    }

    if (state.catalog.size < 20) {
        try {
            await getChart(null);
        } catch (e) {
            showToast("Couldn't pick a movie – check your internet");
            return;
        }
    }

    const recentIds = new Set(state.recent.slice(0, 10).map(m => m.id));
    const pool = [...state.catalog.values()].filter(m => m.poster && m.plot && !recentIds.has(m.id));
    const list = pool.length ? pool : [...state.catalog.values()];
    const pick = list[Math.floor(Math.random() * list.length)];
    if (pick) openDetails(pick.id, { surprise: true });
}


/* ---------- 14. EFFECTS (intro, tilt, parallax, reveal) ---------- */

const introStart = Date.now();

function setupIntro() {
    let seen = false;
    try {
        seen = sessionStorage.getItem("cinescope_intro") === "1";
        sessionStorage.setItem("cinescope_intro", "1");
    } catch (e) { /* ignore */ }

    if (seen || reducedMotion) {
        dom.intro.remove();
        dom.intro = null;
        return;
    }
    dom.intro.addEventListener("click", () => finishIntro());
    setTimeout(finishIntro, 3200); // never wait longer than this
}

function finishIntro() {
    if (!dom.intro) return;
    dom.intro.classList.add("done");
    const intro = dom.intro;
    dom.intro = null;
    setTimeout(() => intro.remove(), 800);
}

function hideIntro() {
    if (!dom.intro) return;
    const wait = Math.max(0, 1400 - (Date.now() - introStart)); // let the logo animation finish
    setTimeout(finishIntro, wait);
}

// 3D tilt + light shine on movie posters (mouse only)
function setupTilt() {
    if (reducedMotion || !window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    let active = null;

    function reset(poster) {
        poster.classList.remove("tilting");
        ["--rx", "--ry"].forEach(prop => poster.style.removeProperty(prop));
    }

    document.addEventListener("pointermove", event => {
        const poster = event.target.closest(".card-poster");
        if (active && active !== poster) reset(active);
        active = poster;
        if (!poster) return;

        const rect = poster.getBoundingClientRect();
        const x = (event.clientX - rect.left) / rect.width;
        const y = (event.clientY - rect.top) / rect.height;
        poster.classList.add("tilting");
        poster.style.setProperty("--rx", `${((0.5 - y) * 14).toFixed(2)}deg`);
        poster.style.setProperty("--ry", `${((x - 0.5) * 16).toFixed(2)}deg`);
        poster.style.setProperty("--mx", `${(x * 100).toFixed(1)}%`);
        poster.style.setProperty("--my", `${(y * 100).toFixed(1)}%`);
    }, { passive: true });

    document.addEventListener("pointerleave", () => {
        if (active) reset(active);
        active = null;
    });
}

// Fade rows in when they scroll into view
function setupReveal() {
    const items = document.querySelectorAll(".reveal");
    if (reducedMotion || !("IntersectionObserver" in window)) {
        items.forEach(el => el.classList.add("visible"));
        return;
    }
    revealObserver = new IntersectionObserver(entries => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                entry.target.classList.add("visible");
                revealObserver.unobserve(entry.target);
            }
        });
    }, { rootMargin: "0px 0px -60px 0px" });
    items.forEach(el => revealObserver.observe(el));
}

// Navbar, back-to-top and hero parallax while scrolling
let scrollTicking = false;
function onScroll() {
    if (scrollTicking) return;
    scrollTicking = true;
    requestAnimationFrame(() => {
        const y = window.scrollY;
        dom.navbar.classList.toggle("solid", state.route.name !== "home" || y > 40);
        dom.toTop.classList.toggle("show", y > 700);

        if (!reducedMotion && state.route.name !== "browse" && y < 900) {
            dom.heroSlides.style.transform = `translate3d(0, ${y * 0.3}px, 0)`;
            dom.heroSlides.style.opacity = String(Math.max(0.15, 1 - y / 750));
        }
        scrollTicking = false;
    });
}


/* ---------- 15. ROUTER (navigation with browser back/forward) ---------- */

function parseRoute() {
    const parts = location.hash.replace(/^#\/?/, "").split("/");
    const name = parts[0];
    const value = decodeURIComponent(parts.slice(1).join("/") || "");
    if (name === "browse") return { name: "browse", id: value || "top" };
    if (name === "search" && value.trim()) return { name: "search", id: value.trim() };
    if (name === "favorites") return { name: "favorites" };
    if (name === "movie" && value) return { name: "movie", id: value };
    return { name: "home" };
}

function handleRoute() {
    const route = parseRoute();
    closeDetails();
    closeSuggest();
    toggleThemeMenu(false);
    state.route = route;

    const home = route.name === "home" || route.name === "movie";
    const view = home ? dom.homeView : dom.listView;
    dom.homeView.classList.toggle("hidden", !home);
    dom.listView.classList.toggle("hidden", home);

    // Page transition
    view.classList.remove("view-enter");
    void view.offsetWidth;
    view.classList.add("view-enter");

    dom.navLinks.forEach(link => link.classList.toggle("active",
        link.dataset.route === route.name ||
        (link.dataset.route === "home" && route.name === "movie") ||
        (link.dataset.route === "browse" && route.name === "search")));

    window.scrollTo(0, 0);
    onScroll();

    if (route.name !== "search") dom.searchInput.value = "";
    if (route.name === "browse") openBrowse(route.id);
    if (route.name === "search") openSearch(route.id);
    if (route.name === "favorites") openFavorites();
    if (route.name === "movie") openDetails(route.id);
    if (home) {
        renderRecentRow();
        renderPicked();
    }
}


/* ---------- 16. EVENTS & START ---------- */

function handleClick(event) {
    // Close pop-ups when clicking somewhere else
    if (!event.target.closest(".theme-wrap")) toggleThemeMenu(false);
    if (!event.target.closest(".search-form")) closeSuggest();

    const target = event.target.closest("[data-action]");
    if (!target) return;
    const { action, id } = target.dataset;

    switch (action) {
        case "details":           openDetails(id); break;
        case "trailer":           openDetails(id, { play: true }); break;
        case "play-trailer":      playDetailsTrailer(); break;
        case "fav":               event.stopPropagation(); toggleFavorite(target.dataset.favId, target); break;
        case "share":             shareMovie(id); break;
        case "close-modal":       closeDetails(); break;
        case "hero-prev":         showHeroSlide(state.hero.index - 1); startHeroTimer(); break;
        case "hero-next":         showHeroSlide(state.hero.index + 1); startHeroTimer(); break;
        case "hero-go":           showHeroSlide(Number(target.dataset.index)); startHeroTimer(); break;
        case "row-left":          scrollRow(target, -1); break;
        case "row-right":         scrollRow(target, 1); break;
        case "retry-row":         loadRow(target.closest(".row")); break;
        case "reload":            state.charts.clear(); loadHome(); handleRoute(); break;
        case "clear-recent":      clearRecent(); break;
        case "surprise":          surprise(target); break;
        case "toggle-theme-menu": toggleThemeMenu(); break;
        case "set-theme":         applyTheme(target.dataset.theme, true); toggleThemeMenu(false); break;
        case "run-search":        dom.searchInput.value = target.dataset.term; runSearch(target.dataset.term); break;
        case "remove-search":
            event.stopPropagation();
            state.searches = state.searches.filter(t => t !== target.dataset.term);
            save(KEYS.searches, state.searches);
            showRecentSearches();
            dom.searchInput.focus();
            break;
        case "clear-searches":
            event.stopPropagation();
            state.searches = [];
            save(KEYS.searches, state.searches);
            closeSuggest();
            break;
    }
}

function cacheDom() {
    [
        "intro", "navbar", "searchForm", "searchInput", "micBtn", "suggestBox", "favCount", "themeBtn",
        "themeMenu", "homeView", "listView", "heroSlides", "heroDots", "heroProgress", "homeChips",
        "top10Track", "recentRow", "recentTrack", "pickedRow", "pickedTrack", "pickedTitle", "pickedLink",
        "rows", "listChips", "listTitle", "listSub", "sortSelect", "clearFavBtn", "grid", "pagination",
        "pageNumbers", "prevBtn", "nextBtn", "pageInfo", "modal", "modalContent", "toast", "toTop"
    ].forEach(id => {
        dom[id] = document.getElementById(id);
        if (!dom[id]) console.error(`CineScope: #${id} is missing in index.html`);
    });
    dom.navLinks = document.querySelectorAll(".nav-link");
}

function bindEvents() {
    document.addEventListener("click", handleClick);

    // Smart search
    dom.searchForm.addEventListener("submit", event => {
        event.preventDefault();
        const active = dom.suggestBox.querySelector(".suggest-item.active");
        if (active && !dom.suggestBox.classList.contains("hidden")) {
            active.click();
            return;
        }
        runSearch(dom.searchInput.value);
    });
    dom.searchInput.addEventListener("input", handleSearchInput);
    dom.searchInput.addEventListener("focus", handleSearchInput);
    dom.searchInput.addEventListener("keydown", event => {
        if (event.key === "ArrowDown") { event.preventDefault(); moveSuggestion(1); }
        if (event.key === "ArrowUp") { event.preventDefault(); moveSuggestion(-1); }
        if (event.key === "Escape") { closeSuggest(); dom.searchInput.blur(); }
    });

    // List view
    dom.sortSelect.addEventListener("change", () => {
        state.sort = dom.sortSelect.value;
        state.page = 1;
        renderList();
    });
    dom.prevBtn.addEventListener("click", () => goToPage(state.page - 1));
    dom.nextBtn.addEventListener("click", () => goToPage(state.page + 1));
    dom.pageNumbers.addEventListener("click", event => {
        const btn = event.target.closest("[data-page]");
        if (btn) goToPage(Number(btn.dataset.page));
    });
    dom.clearFavBtn.addEventListener("click", clearFavorites);

    // Details window: click outside or press Esc to close
    dom.modal.addEventListener("click", event => {
        if (event.target === dom.modal) closeDetails();
    });

    // Keyboard shortcuts
    document.addEventListener("keydown", event => {
        if (event.key === "Escape") {
            closeDetails();
            toggleThemeMenu(false);
        }
        const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName);
        if (event.key === "/" && !typing) {
            event.preventDefault();
            dom.searchInput.focus();
        }
    });

    window.addEventListener("hashchange", handleRoute);
    window.addEventListener("scroll", onScroll, { passive: true });
    dom.toTop.addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));
}

function init() {
    cacheDom();
    setupIntro();

    state.favorites = validMovies(load(KEYS.favorites, []));
    state.recent = validMovies(load(KEYS.recent, []));
    state.searches = (load(KEYS.searches, []) || []).filter(t => typeof t === "string");
    applyTheme(load(KEYS.theme, "dark"));

    updateFavBadge();
    renderChips(dom.homeChips, "", true);
    buildRows();
    bindEvents();
    setupVoiceSearch();
    setupTilt();
    setupReveal();

    loadHome();     
    handleRoute();   
}

document.addEventListener("DOMContentLoaded", init);