export interface AuthPageContent {
  signInTitle: string;
  signInSubtitle: string;
  signInImageUrl: string;
  signInCaption: string;
  signUpTitle: string;
  signUpSubtitle: string;
  signUpImageUrl: string;
  signUpCaption: string;
  // Legacy shared fields kept for backward compatibility
  imageUrl: string;
  caption: string;
}

export const EMPTY_AUTH_PAGE: AuthPageContent = {
  signInTitle: '',
  signInSubtitle: '',
  signInImageUrl: '',
  signInCaption: '',
  signUpTitle: '',
  signUpSubtitle: '',
  signUpImageUrl: '',
  signUpCaption: '',
  imageUrl: '',
  caption: '',
};

export function parseAuthPage(raw: unknown): AuthPageContent {
  const source = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const text = (key: keyof AuthPageContent) => {
    const value = source[key];
    return typeof value === 'string' ? value.trim() : '';
  };
  const legacyImage = text('imageUrl');
  const legacyCaption = text('caption');
  const hasKey = (key: keyof AuthPageContent) => Object.prototype.hasOwnProperty.call(source, key);

  return {
    signInTitle: text('signInTitle'),
    signInSubtitle: text('signInSubtitle'),
    signInImageUrl: hasKey('signInImageUrl') ? text('signInImageUrl') : legacyImage,
    signInCaption: hasKey('signInCaption') ? text('signInCaption') : legacyCaption,
    signUpTitle: text('signUpTitle'),
    signUpSubtitle: text('signUpSubtitle'),
    signUpImageUrl: hasKey('signUpImageUrl') ? text('signUpImageUrl') : legacyImage,
    signUpCaption: hasKey('signUpCaption') ? text('signUpCaption') : legacyCaption,
    imageUrl: legacyImage,
    caption: legacyCaption,
  };
}
