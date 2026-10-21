import { dataFor,mode,answer,emptyData } from './fixtures.js';
const invalidation=()=>Promise.resolve();
const node=path=>new Proxy(()=>{}, {get:(_,key)=>{
 if(key==='useQuery')return (input,opts)=>({data:opts?.enabled===false?undefined:mode==='loading'||mode==='error'?undefined:mode==='empty'?emptyData(dataFor(path,input),path):dataFor(path,input),isLoading:mode==='loading',isError:mode==='error',error:mode==='error'?new Error('Sin conexión de demo'):null,refetch:invalidation});
 if(key==='useMutation')return (opts={})=>{const mutateAsync=async input=>{const result=await answer(path,input);await opts.onSuccess?.(result,input);return result;};return {mutate:input=>{void mutateAsync(input).catch(e=>opts.onError?.(e));},mutateAsync,isPending:false};};
 if(key==='invalidate'||key==='refetch')return invalidation;
 return node(path?`${path}.${key}`:key);
}});
export const api=new Proxy({}, {get:(_,key)=>key==='useUtils'?()=>node(''):node(key)});
