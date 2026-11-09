/** Fixed at bundle time; packaged builds default to release. */
declare const __ENTROPIA_DEVELOPMENT__: boolean;
declare const __ENTROPIA_CHECKOUT__: string;
declare const __ENTROPIA_NODE__: string;
export const developmentClient = typeof __ENTROPIA_DEVELOPMENT__ !== 'undefined' && __ENTROPIA_DEVELOPMENT__;
export const developmentCheckout = developmentClient && typeof __ENTROPIA_CHECKOUT__ !== 'undefined' ? __ENTROPIA_CHECKOUT__ : '';
export const developmentNode = developmentClient && typeof __ENTROPIA_NODE__ !== 'undefined' ? __ENTROPIA_NODE__ : '';
