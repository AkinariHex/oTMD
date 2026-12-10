type Ask = (url: string) => Promise<boolean>;

let ask: Ask | null = null;

// ExternalLinkDialog registers itself here, so openExternal can ask from outside React.
export const setExternalLinkPrompt = (next: Ask | null) => {
  ask = next;
};

export const confirmExternalLink = (url: string): Promise<boolean> => (ask ? ask(url) : Promise.resolve(true));
