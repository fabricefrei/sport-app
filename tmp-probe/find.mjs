// "css >> text or number": the first visible one with that text, or the n-th visible one
export const FIND = `(sel)=>{const [q,t]=sel.split(' >> ');let l=[...document.querySelectorAll(q)].filter(e=>e.offsetWidth&&!e.closest('.view--pending,.view-ghost,.is-closing'));if(t!==undefined)l=/^\\d+$/.test(t)?[l[+t]]:l.filter(e=>e.textContent.includes(t));return l[0]}`;
