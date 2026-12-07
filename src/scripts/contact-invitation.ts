// Hydrate the Contact video poster lazily and trigger the single entrance reveal.
const contactVideo = document.querySelector<HTMLVideoElement>('[data-contact-video]');
if (contactVideo && !contactVideo.poster && contactVideo.dataset.poster) {
  contactVideo.poster = contactVideo.dataset.poster;
}

const invitationCopy = document.querySelector<HTMLElement>('.home-contact-copy');
if (
  invitationCopy &&
  !matchMedia('(prefers-reduced-motion: reduce)').matches &&
  'IntersectionObserver' in window
) {
  invitationCopy.dataset.reveal = 'pending';
  const reveal = () => {
    invitationCopy.dataset.reveal = 'visible';
    observer.disconnect();
    invitationCopy.removeEventListener('focusin', reveal);
  };
  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) reveal();
    },
    { threshold: 0.3 },
  );
  observer.observe(invitationCopy);
  invitationCopy.addEventListener('focusin', reveal);
}

export {};
