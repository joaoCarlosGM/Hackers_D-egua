/** Advisory only, for instructors. Never modifies server validation or grades.
 * Only syntactic differences around a flag envelope are considered.
 */
export function flagFormattingReview(expected:string,submitted:string|null):"format_only"|"different"|"exact"|"unavailable"{
 if(submitted===null)return "unavailable";
 if(submitted===expected)return "exact";
 const canonical=(input:string):string=>{
  let s=input.trim().replace(/^["'`]+|["'`]+$/g,"").trim();
  const wrapper=s.match(/^flag\s*[({]\s*(.*?)\s*[)}]$/i);
  if(wrapper)s=wrapper[1];
  return s.trim().toLowerCase();
 };
 return canonical(submitted)===canonical(expected)?"format_only":"different";
}
