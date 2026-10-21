export const useRouter=()=>({push:href=>window.reviewNavigate?.(href),refresh:()=>{},replace:href=>window.reviewNavigate?.(href),back:()=>history.back()});
export const useSearchParams=()=>new URLSearchParams(location.search);
export const usePathname=()=>window.reviewPath||'/';
