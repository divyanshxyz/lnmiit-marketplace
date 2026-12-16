// Hero feed captures (light/dark desktop 2880x1800 + light/dark mobile 780x1128),
// uploaded to the Cloudinary "site" folder (distinct from the listings namespace
// the signature route and purge/sweep workers own). Desktop captures clip cleanly
// below the AppShell header to prevent a duplicate top navbar on the landing; mobile
// captures frame the search bar, filter chips, and first two listings in full.
// The og:image in index.html uses the deterministic w_1200,h_630,c_fill crop of
// the desktop light capture.

export interface HeroImageAsset {
  src: string;
  width: number;
  height: number;
}

export const HERO_IMAGE: HeroImageAsset = {
  src: "https://res.cloudinary.com/eja6wua5/image/upload/f_auto,q_auto/v1797418751/site/zsundgubmpvicrear4vi.png",
  width: 2880,
  height: 1800,
};

export const HERO_IMAGE_DARK: HeroImageAsset = {
  src: "https://res.cloudinary.com/eja6wua5/image/upload/f_auto,q_auto/v1797418756/site/mmlzinoc6uezxlqlefez.png",
  width: 2880,
  height: 1800,
};

export const HERO_IMAGE_MOBILE: HeroImageAsset = {
  src: "https://res.cloudinary.com/eja6wua5/image/upload/f_auto,q_auto/v1797418757/site/aobtv02wug0xq2xiqare.png",
  width: 780,
  height: 1128,
};

export const HERO_IMAGE_MOBILE_DARK: HeroImageAsset = {
  src: "https://res.cloudinary.com/eja6wua5/image/upload/f_auto,q_auto/v1797418758/site/o0ks0pfiaijbbampdhvy.png",
  width: 780,
  height: 1128,
};
