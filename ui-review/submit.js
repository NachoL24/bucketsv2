export * from '../src/lib/offline/submit';
export const isCapacitorClient=()=>['notifications','offline'].includes(new URLSearchParams(location.search).get('screen'));
export const isCapacitorAndroidClient=()=>false;
