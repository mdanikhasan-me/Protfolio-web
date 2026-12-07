import Lenis from 'lenis';
import { clamp, smoothstep } from '../lib/anik-glyphs';
import { boundedProjectIndex } from '../lib/project-state';
import { referenceMotionState } from '../lib/reference-motion-state';

const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
const mobileMotionQuery = window.matchMedia('(max-width: 820px), (hover: none) and (pointer: coarse)');

const smoothScroller = new Lenis({
  anchors: true,
  lerp: reducedMotionQuery.matches ? 1 : 0.1,
  smoothWheel: !reducedMotionQuery.matches,
  wheelMultiplier: 1,
});

const lifecycle = new AbortController();
const signal = lifecycle.signal;

window.addEventListener(
  'portfolio:reload-top',
  () => {
    smoothScroller.scrollTo(0, { immediate: true, force: true });
  },
  { signal },
);

const aboutSection = document.querySelector<HTMLElement>('[data-melt-section]');
const visionSection = document.querySelector<HTMLElement>('.vision-chapter');
const serviceDimension = document.querySelector<HTMLElement>('[data-service-dimension]');
const spotlightStop = document.querySelector<HTMLElement>('[data-service-stop="spotlight"]');
const curveSection = document.querySelector<HTMLElement>('[data-curve-work]');
const openingSection = document.querySelector<HTMLElement>('[data-reference-opening]');
const worksOutro = document.querySelector<HTMLElement>('[data-works-outro]');
const lightChapters = document.querySelector<HTMLElement>('[data-light-chapters]');
const contactSection = document.querySelector<HTMLElement>('.home-contact');
const contactStage = document.querySelector<HTMLElement>('.home-contact-stage');
const siteFooter = document.querySelector<HTMLElement>('.site-footer');
const headerEl = document.querySelector<HTMLElement>('.reference-global-nav');

const curveLeadIn = 0.35;
const curveCards = Array.from(curveSection?.querySelectorAll<HTMLElement>('[data-curve-card]') ?? []);
const curveTitle = curveSection?.querySelector<HTMLElement>('[data-curve-title]');
const curveDescription = curveSection?.querySelector<HTMLElement>('[data-curve-description]');
const curveKind = curveSection?.querySelector<HTMLElement>('[data-curve-kind]');
const curveDate = curveSection?.querySelector<HTMLTimeElement>('[data-curve-date]');
const curveAnnotation = curveSection?.querySelector<HTMLElement>('[data-curve-annotation]');
const curveRole = curveSection?.querySelector<HTMLElement>('[data-curve-role]');
const curveLink = curveSection?.querySelector<HTMLAnchorElement>('[data-curve-link]');
const curveCount = curveSection?.querySelector<HTMLElement>('[data-curve-count]');
const previousButton = curveSection?.querySelector<HTMLButtonElement>('[data-curve-previous]');
const nextButton = curveSection?.querySelector<HTMLButtonElement>('[data-curve-next]');

const sectionRail = document.querySelector<HTMLElement>('[data-section-rail]');
const sectionLinks = [...document.querySelectorAll<HTMLAnchorElement>('[data-section-link]')];
const sectionNames = ['top', 'works', 'about', 'vision', 'services'] as const;
const sectionLandmarks: Array<HTMLElement | null> = [
  null,
  curveSection,
  aboutSection,
  visionSection,
  serviceDimension,
];

let worksOutroTop = 0;
let worksOutroHeight = 1;
let curveDocumentTop = 0;
let curveSectionHeight = 0;
let lightTop = Infinity;
let lightDarkHandoff = Infinity;
let spotlightHideStart = Infinity;
let contactStart = Infinity;
let contactStageTop = Infinity;
let contactStageHeight = 0;
let footerTop = Infinity;
let sectionStarts = sectionLandmarks.map(() => 0);

let activeProject = -1;
let railActive = -1;
let targetCurveTrigger = 0;
let renderedCurveTrigger = 0;
let renderedCurveProgress = 0;
let curveSettling = false;
let lastMotionFrame = performance.now();
let lastCurvePresence = '';
let lastContactClip = '';
let curveNearViewport = Boolean(curveSection);
let resizeRaf = 0;

type SectionBounds = { top: number; bottom: number; height: number };
const curveViewportBounds: SectionBounds = { top: 0, bottom: 0, height: 0 };

function updateSectionRail() {
  const probe = window.scrollY + window.innerHeight * 0.35;
  let active = 0;
  sectionStarts.forEach((top, index) => {
    if (probe >= top) active = index;
  });
  if (active !== railActive) {
    sectionLinks.forEach((link, index) => {
      if (index === active) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    });
    if (railActive !== -1) {
      window.dispatchEvent(
        new CustomEvent('portfolio:section-change', { detail: { section: sectionNames[active] } }),
      );
    }
    railActive = active;
  }
  const hidden = String(
    window.scrollY < window.innerHeight * 0.45 ||
      window.scrollY + window.innerHeight * 0.25 >= spotlightHideStart ||
      window.scrollY + window.innerHeight * 0.5 >= contactStart,
  );
  if (sectionRail && sectionRail.dataset.hidden !== hidden) {
    sectionRail.dataset.hidden = hidden;
  }
}

function measureMotionSections() {
  resizeRaf = 0;
  const pageY = window.scrollY;
  if (lightChapters) {
    const b = lightChapters.getBoundingClientRect();
    lightTop = pageY + b.top;
    const visionTopY = visionSection ? pageY + visionSection.getBoundingClientRect().top : pageY + b.bottom;
    // Flip header from dark-on-light to white-on-dark right as the A side-screen portal fills the viewport.
    lightDarkHandoff = serviceDimension
      ? visionTopY + window.innerHeight * 1.48
      : pageY + b.bottom;
  }
  spotlightHideStart =
    spotlightStop && spotlightStop.offsetHeight > 0
      ? pageY + spotlightStop.getBoundingClientRect().top
      : Infinity;
  if (worksOutro) {
    const b = worksOutro.getBoundingClientRect();
    worksOutroTop = pageY + b.top;
    worksOutroHeight = Math.max(1, b.height);
  }
  if (curveSection) {
    const b = curveSection.getBoundingClientRect();
    curveDocumentTop = pageY + b.top;
    curveSectionHeight = Math.max(1, b.height);
  }
  contactStart = contactSection ? pageY + contactSection.getBoundingClientRect().top : Infinity;
  if (contactStage) {
    const b = contactStage.getBoundingClientRect();
    contactStageTop = pageY + b.top;
    contactStageHeight = b.height;
  }
  footerTop = siteFooter ? pageY + siteFooter.getBoundingClientRect().top : Infinity;
  sectionStarts = sectionLandmarks.map((el) => (el ? pageY + el.getBoundingClientRect().top : 0));
  updateSectionRail();
}

const scheduleMeasure = () => {
  if (!resizeRaf) resizeRaf = requestAnimationFrame(measureMotionSections);
};

function readCurveBounds() {
  curveViewportBounds.top = curveDocumentTop - window.scrollY;
  curveViewportBounds.height = curveSectionHeight;
  curveViewportBounds.bottom = curveViewportBounds.top + curveViewportBounds.height;
  return curveViewportBounds;
}

measureMotionSections();

const resizeObserver = 'ResizeObserver' in window ? new ResizeObserver(scheduleMeasure) : null;
[curveSection, lightChapters, worksOutro, contactSection].forEach((el) => {
  if (el) resizeObserver?.observe(el);
});
if (document.fonts?.ready) {
  void document.fonts.ready.then(scheduleMeasure).catch(() => undefined);
}

const nearObserver =
  'IntersectionObserver' in window
    ? new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.target === curveSection) curveNearViewport = entry.isIntersecting;
          });
        },
        { rootMargin: '100% 0px' },
      )
    : null;
if (curveSection) nearObserver?.observe(curveSection);

// Lazy-play homepage contact MP4/WebM video only when scrolled near viewport.
const contactVideo = document.querySelector<HTMLVideoElement>('[data-contact-video]');
const videoObserver =
  contactVideo && 'IntersectionObserver' in window
    ? new IntersectionObserver(
        ([entry]) => {
          if (!contactVideo) return;
          if (entry?.isIntersecting && !reducedMotionQuery.matches) {
            void contactVideo.play().catch(() => undefined);
          } else {
            contactVideo.pause();
          }
        },
        { rootMargin: '300px 0px' },
      )
    : null;
if (contactVideo) videoObserver?.observe(contactVideo);

function setActiveProject(index: number) {
  if (!curveCards.length) return;
  const nextProject = Math.round(clamp(index, 0, curveCards.length - 1));
  if (nextProject === activeProject) return;
  activeProject = nextProject;
  const card = curveCards[activeProject];
  if (!card) return;

  curveCards.forEach((item, itemIndex) => {
    const active = itemIndex === activeProject;
    item.dataset.active = String(active);
    const link = item.querySelector<HTMLAnchorElement>('a');
    if (link) {
      if (active) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
  });

  if (curveTitle) curveTitle.textContent = card.dataset.projectTitle ?? '';
  if (curveDescription) curveDescription.textContent = card.dataset.projectDescription ?? '';
  if (curveKind) curveKind.textContent = card.dataset.projectKind ?? '';
  if (curveDate) {
    curveDate.dateTime = card.dataset.projectUpdated ?? '';
    curveDate.textContent = (card.dataset.projectUpdated ?? '').replaceAll('-', '.');
  }
  if (curveAnnotation) curveAnnotation.textContent = card.dataset.projectAnnotation ?? '';
  if (curveRole) curveRole.textContent = card.dataset.projectRole ?? '';
  if (curveLink && card.dataset.projectRoute) curveLink.href = card.dataset.projectRoute;
  if (curveCount) {
    curveCount.textContent = `${String(activeProject + 1).padStart(2, '0')} / ${String(curveCards.length).padStart(2, '0')}`;
  }
  if (previousButton) previousButton.disabled = activeProject === 0;
  if (nextButton) nextButton.disabled = activeProject === curveCards.length - 1;
}

function renderCurve(progress: number) {
  if (!curveSection || !curveCards.length) return;
  const entrance = Math.min(1, progress * 2);
  const exit = Math.min(1, (curveCards.length + 1 - progress) * 2);
  const sectionPresence = clamp(Math.min(entrance, exit), 0, 1);
  const curvePresence = sectionPresence.toFixed(4);
  const railVisible = String(sectionPresence > 0.02);
  if (curveSection.dataset.railActive !== railVisible) curveSection.dataset.railActive = railVisible;
  if (curvePresence !== lastCurvePresence) {
    curveSection.style.setProperty('--curve-presence', curvePresence);
    lastCurvePresence = curvePresence;
  }
  referenceMotionState.curveProgress = Math.round(progress * 100_000) / 100_000;

  if (curveSection.dataset.webglGallery === 'true') return;

  const compactStage = mobileMotionQuery.matches;
  const w = window.innerWidth;
  const h = window.innerHeight;
  const horizontalRadius = Math.min(compactStage ? 440 : 1080, w * (compactStage ? 0.74 : 0.57));
  const verticalStep = Math.min(compactStage ? 48 : 92, h * (compactStage ? 0.055 : 0.085));
  const depthRadius = Math.min(compactStage ? 120 : 270, w * (compactStage ? 0.2 : 0.145));

  curveCards.forEach((card, index) => {
    const offset = index + 1 - progress;
    const distance = Math.abs(offset);
    const x = Math.sin(offset) * horizontalRadius;
    const y = offset * verticalStep;
    const z = (Math.cos(offset) - 1) * depthRadius;
    const rotationY = clamp(offset * (180 / Math.PI) * 0.6, -86, 86);
    const scale = (compactStage ? 0.94 : 0.9) + (compactStage ? 0.12 : 0.2) * (1 - Math.min(1, distance));
    const opacity = (1 - smoothstep(0.8, 2.5, distance)) * sectionPresence;

    card.style.setProperty('--curve-x', `${x.toFixed(2)}px`);
    card.style.setProperty('--curve-y', `${y.toFixed(2)}px`);
    card.style.setProperty('--curve-rotate', '0deg');
    card.style.setProperty('--curve-rotate-y', `${rotationY.toFixed(3)}deg`);
    card.style.setProperty('--curve-z', `${z.toFixed(2)}px`);
    card.style.setProperty('--curve-scale', scale.toFixed(3));
    card.style.opacity = opacity.toFixed(3);
    card.style.zIndex = String(100 - Math.round(distance * 10));
    card.style.pointerEvents = distance <= 0.58 && sectionPresence > 0.7 ? 'auto' : 'none';
  });
}

function updateAll(timestamp = performance.now()) {
  const deltaSeconds = Math.min(0.05, Math.max(1 / 240, (timestamp - lastMotionFrame) / 1000));
  lastMotionFrame = timestamp;

  const openingActive = window.scrollY < window.innerHeight * 0.95;
  if (openingSection && openingSection.dataset.openingActive !== String(openingActive)) {
    openingSection.style.setProperty('--opening-ui-presence', openingActive ? '1' : '0');
    openingSection.dataset.openingActive = String(openingActive);
  }

  if (curveSection && curveCards.length) {
    const bounds = readCurveBounds();
    const lead = window.innerHeight * curveLeadIn;
    targetCurveTrigger = clamp((lead - bounds.top) / Math.max(1, bounds.height + lead), 0, 1);
    referenceMotionState.worksProgress = targetCurveTrigger;

    if (!curveNearViewport && (targetCurveTrigger === 0 || targetCurveTrigger === 1)) {
      renderedCurveTrigger = targetCurveTrigger;
      renderedCurveProgress = targetCurveTrigger * (curveCards.length + 1);
    }
    renderedCurveTrigger += (targetCurveTrigger - renderedCurveTrigger) * Math.min(1, deltaSeconds * 10);
    const continuousProgress = renderedCurveTrigger * (curveCards.length + 1);
    referenceMotionState.wallProjectProgress = continuousProgress;
    const nearestProjectStop = Math.round(continuousProgress);
    const targetCurveProgress = nearestProjectStop - (nearestProjectStop - continuousProgress) * 0.4;
    renderedCurveProgress += (targetCurveProgress - renderedCurveProgress) * Math.min(1, deltaSeconds * 5);
    if (Math.abs(targetCurveProgress - renderedCurveProgress) < 0.0005) {
      renderedCurveProgress = targetCurveProgress;
    }
    curveSettling =
      Math.abs(targetCurveTrigger - renderedCurveTrigger) > 0.0002 ||
      Math.abs(targetCurveProgress - renderedCurveProgress) > 0.0005;
    renderCurve(renderedCurveProgress);
    setActiveProject(Math.floor(renderedCurveProgress - 0.5));
  }
}

function selectProject(index: number) {
  if (!curveSection || curveCards.length < 2) return;
  const target = Math.round(clamp(index, 0, curveCards.length - 1));
  const triggerProgress = (target + 1) / (curveCards.length + 1);
  const lead = window.innerHeight * curveLeadIn;
  const scrollTarget = curveDocumentTop - lead + triggerProgress * (curveSectionHeight + lead);
  smoothScroller.scrollTo(scrollTarget, reducedMotionQuery.matches ? { immediate: true } : { duration: 1 });
}

function advanceProject(direction: -1 | 1) {
  const current = Math.max(0, activeProject);
  const target = boundedProjectIndex(current, direction, curveCards.length);
  if (target === current) return false;
  selectProject(target);
  return true;
}

if (curveSection && curveCards.length) {
  curveSection.dataset.enhanced = 'true';
  curveSection.style.setProperty('--curve-items', String(curveCards.length));
  setActiveProject(0);
  renderCurve(renderedCurveProgress);

  previousButton?.addEventListener('click', () => advanceProject(-1), { signal });
  nextButton?.addEventListener('click', () => advanceProject(1), { signal });
  curveSection.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        advanceProject(-1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        advanceProject(1);
      }
    },
    { signal },
  );
}

let worksSnapTimer = 0;
let worksSnapInFlight = false;
let lastWorksInputAt = 0;
let wheelOwnsSnap = false;

const yieldToNativeScroll = () => {
  wheelOwnsSnap = false;
  window.clearTimeout(worksSnapTimer);
  worksSnapInFlight = false;
  smoothScroller.scrollTo(window.scrollY, { immediate: true, force: true });
};

window.addEventListener(
  'pointerdown',
  (event) => {
    if (event.button === 1 || event.clientX >= document.documentElement.clientWidth) {
      yieldToNativeScroll();
    }
  },
  { passive: true, signal },
);
window.addEventListener(
  'keydown',
  (event) => {
    if (
      ['Home', 'End', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', ' '].includes(event.key) &&
      !(event.target instanceof HTMLElement && event.target.closest('input,textarea,select,[contenteditable="true"]'))
    ) {
      yieldToNativeScroll();
    }
  },
  { signal },
);
window.addEventListener(
  'scroll',
  () => {
    if (Math.abs(window.scrollY - smoothScroller.animatedScroll) > 2) yieldToNativeScroll();
    else if (smoothScroller.isScrolling === 'native') {
      wheelOwnsSnap = false;
      window.clearTimeout(worksSnapTimer);
    }
  },
  { passive: true, signal },
);

const snapWorksToNearestProject = () => {
  worksSnapTimer = 0;
  if (!wheelOwnsSnap || !curveSection || !curveCards.length || worksSnapInFlight || !curveNearViewport) return;
  if (smoothScroller.isScrolling !== false || performance.now() - lastWorksInputAt < 220) {
    worksSnapTimer = window.setTimeout(snapWorksToNearestProject, 120);
    return;
  }
  const bounds = readCurveBounds();
  if (bounds.top > 0 || bounds.bottom < window.innerHeight) return;
  const lead = window.innerHeight * curveLeadIn;
  const trigger = (lead - bounds.top) / (curveSectionHeight + lead);
  const stop = Math.round(trigger * (curveCards.length + 1));
  if (stop < 1 || stop > curveCards.length) return;
  const scrollTarget = curveDocumentTop - lead + (stop / (curveCards.length + 1)) * (curveSectionHeight + lead);
  if (Math.abs(scrollTarget - window.scrollY) < 1) return;
  worksSnapInFlight = true;
  smoothScroller.scrollTo(scrollTarget, {
    ...(reducedMotionQuery.matches ? { immediate: true } : { duration: 1 }),
    onComplete: () => {
      worksSnapInFlight = false;
    },
  });
};

const unsubscribeWorksInput = smoothScroller.on('virtual-scroll', () => {
  wheelOwnsSnap = true;
  lastWorksInputAt = performance.now();
  worksSnapInFlight = false;
  window.clearTimeout(worksSnapTimer);
});
const unsubscribeWorksSnap = smoothScroller.on('scroll', () => {
  if (!wheelOwnsSnap || worksSnapInFlight || !curveNearViewport || smoothScroller.isScrolling !== false) return;
  window.clearTimeout(worksSnapTimer);
  worksSnapTimer = window.setTimeout(snapWorksToNearestProject, reducedMotionQuery.matches ? 80 : 220);
});

window.addEventListener('resize', scheduleMeasure, { passive: true, signal });

let motionLoopRunning = true;
let smoothScrollAnimationFrame = 0;
let lastLoopScrollY = -1;
let lastLoopInnerH = -1;

const smoothScrollFrame = (time: number) => {
  smoothScrollAnimationFrame = 0;
  if (!motionLoopRunning || document.hidden) return;
  smoothScroller.raf(time);
  const sy = window.scrollY;
  const vh = Math.max(1, window.innerHeight);
  const scrollMoved = sy !== lastLoopScrollY || vh !== lastLoopInnerH || smoothScroller.isScrolling !== false;
  if (scrollMoved) {
    lastLoopScrollY = sy;
    lastLoopInnerH = vh;
    referenceMotionState.worksOutroProgress = clamp((sy + vh - worksOutroTop) / worksOutroHeight, 0, 1);
    updateSectionRail();

    if (contactStage && sy + vh > contactStart) {
      const clip = Math.max(0, Math.min(contactStageHeight, 104 - (contactStageTop - sy)));
      const value = `${clip}px`;
      if (value !== lastContactClip) {
        contactStage.style.setProperty('--contact-clip-top', value);
        lastContactClip = value;
      }
    }

    const headerSampleY = sy + 64;
    const surface = headerSampleY >= lightTop && headerSampleY < lightDarkHandoff ? 'light' : 'dark';
    if (document.documentElement.dataset.referenceSurface !== surface) {
      document.documentElement.dataset.referenceSurface = surface;
    }
    if (headerEl) {
      const hideNav = sy + vh * 0.25 >= footerTop;
      const hideStr = hideNav ? 'true' : 'false';
      if (headerEl.dataset.hidden !== hideStr) headerEl.dataset.hidden = hideStr;
    }
  }

  if (scrollMoved || curveSettling) {
    updateAll(time);
  } else {
    lastMotionFrame = time;
  }
  smoothScrollAnimationFrame = requestAnimationFrame(smoothScrollFrame);
};

const startMotionLoop = () => {
  if (!motionLoopRunning || document.hidden || smoothScrollAnimationFrame) return;
  lastMotionFrame = performance.now();
  smoothScrollAnimationFrame = requestAnimationFrame(smoothScrollFrame);
};

document.addEventListener(
  'visibilitychange',
  () => {
    if (document.hidden) {
      cancelAnimationFrame(smoothScrollAnimationFrame);
      smoothScrollAnimationFrame = 0;
    } else {
      startMotionLoop();
    }
  },
  { signal },
);

reducedMotionQuery.addEventListener(
  'change',
  () => {
    if (reducedMotionQuery.matches) {
      contactVideo?.pause();
    }
  },
  { signal },
);

startMotionLoop();

window.addEventListener(
  'pagehide',
  (event) => {
    motionLoopRunning = false;
    cancelAnimationFrame(smoothScrollAnimationFrame);
    cancelAnimationFrame(resizeRaf);
    smoothScrollAnimationFrame = resizeRaf = 0;
    smoothScroller.stop();
    if (event.persisted) return;
    window.clearTimeout(worksSnapTimer);
    unsubscribeWorksSnap();
    unsubscribeWorksInput();
    lifecycle.abort();
    nearObserver?.disconnect();
    resizeObserver?.disconnect();
    videoObserver?.disconnect();
    smoothScroller.destroy();
  },
  { signal },
);

window.addEventListener(
  'pageshow',
  (event) => {
    if (!event.persisted) return;
    measureMotionSections();
    motionLoopRunning = true;
    smoothScroller.start();
    startMotionLoop();
  },
  { signal },
);

// Mobile menu keyboard Escape (window-scoped) + body scroll lock.
document.querySelectorAll<HTMLDetailsElement>('.reference-mobile-menu').forEach((navigation) => {
  navigation.addEventListener(
    'toggle',
    () => {
      document.body.classList.toggle('nav-open', navigation.open);
    },
    { signal },
  );
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape' && navigation.open) {
        navigation.open = false;
        document.body.classList.remove('nav-open');
        navigation.querySelector<HTMLElement>('summary')?.focus();
      }
    },
    { signal },
  );
  navigation.querySelectorAll('a').forEach((link) => {
    link.addEventListener(
      'click',
      () => {
        navigation.open = false;
        document.body.classList.remove('nav-open');
      },
      { signal },
    );
  });
});
