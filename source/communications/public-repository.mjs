// Pinned identities for issue routing, owner checks and private-store exclusion.
// A public issue, browser input or environment override cannot change these.
export const PUBLIC_REPOSITORY = 'grwtsk/grwtsk.com';
export const OWNER = 176085483;

function issue(number) {
  const path = `${PUBLIC_REPOSITORY}/issues/${number}`;
  return Object.freeze({
    number,
    api: `https://api.github.com/repos/${path}`,
    url: `https://github.com/${path}`
  });
}

export const operations = issue(6);
export const writingReview = issue(11);
