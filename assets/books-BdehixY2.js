import"./modulepreload-polyfill-B5Qt9EMX.js";import"./theme-DucgVWco.js";import{e as o,r as f}from"./books-format-DPqSnR_e.js";const p="books.json",l=document.getElementById("books-grid"),v=document.getElementById("book-stats"),s=document.getElementById("sort-rating"),d=document.getElementById("sort-date");let r=[];async function h(){try{const e=await fetch(p);if(!e.ok)throw new Error("Failed to load books.json");r=await e.json(),r.length>0?(u(r),c("rating")):l.innerHTML="<p>No books found.</p>"}catch(e){console.error("Error fetching books:",e),l.innerHTML=`
      <div style="text-align:center; padding: 2rem;">
        <p>Could not load library.</p>
        <small>If this is the first time you are running this, please wait for the GitHub Action to finish generating the data.</small>
      </div>`}}function c(e){e==="rating"?(s.classList.add("active"),d.classList.remove("active"),r.sort((t,a)=>a.rating-t.rating)):(s.classList.remove("active"),d.classList.add("active"),r.sort((t,a)=>(a.dateRead||a.dateAdded||0)-(t.dateRead||t.dateAdded||0))),s.setAttribute("aria-pressed",e==="rating"),d.setAttribute("aria-pressed",e==="date"),m(r)}function m(e){l.innerHTML="",e.forEach(t=>{const a=document.createElement("div");a.className="book-card";const n=o(t.title),i=o(t.link);a.innerHTML=`
      <div class="book-cover-container">
        <a href="${i}" target="_blank" rel="noopener noreferrer" class="cover-link" aria-label="View ${n}">
          <img src="${o(t.coverUrl)}" alt="${n}" class="book-cover" loading="lazy">
        </a>
      </div>
      <div class="book-info">
        <div class="book-rating" title="${t.rating}/5" aria-label="${t.rating?`${t.rating} out of 5 stars`:"Not rated"}">${f(t.rating)}</div>
        <a href="${i}" target="_blank" rel="noopener noreferrer" class="book-title-link">
            <h3 class="book-title">${n}</h3>
        </a>
        <div class="book-author">by ${o(t.author)}</div>
      </div>
    `,l.appendChild(a)})}function u(e){const t=e.length;let a=0,n=0;e.forEach(g=>{g.rating>0&&(a+=g.rating,n++)});const i=n>0?(a/n).toFixed(2):0;v.innerHTML=`
    <p>Books read <span>${t}</span></p>
    <p>Average rating <span>${i} / 5</span></p>
  `}s.addEventListener("click",()=>c("rating"));d.addEventListener("click",()=>c("date"));h();
