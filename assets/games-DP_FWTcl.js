import"./modulepreload-polyfill-B5Qt9EMX.js";import"./theme-DucgVWco.js";import{e as i,r as g}from"./books-format-DPqSnR_e.js";document.addEventListener("DOMContentLoaded",()=>{fetch("games.json").then(t=>t.json()).then(t=>{d(t)}).catch(t=>{console.error("Error loading games:",t),document.getElementById("games-container").innerHTML="<p>Error loading library. Ensure games.json is present.</p>"})});let r={},o="rating";function d(t){r=t,c(),m(),u()}function p(t){return[...t].sort((e,n)=>{if(o==="rating"){const a=e.user_rating||0;return(n.user_rating||0)-a}else return o==="released"?new Date(n.released)-new Date(e.released):0})}function c(){const t=document.getElementById("games-container");t.innerHTML="";for(const e of p(r.completed)){const n=document.createElement(e.slug?"a":"div");n.className="game-card",e.slug&&(n.href="https://rawg.io/games/"+encodeURIComponent(e.slug),n.target="_blank",n.rel="noopener noreferrer");const a=i(e.title),s=e.user_rating;n.innerHTML=`
      <div class="game-cover-container">
        ${e.image?`<img src="${i(e.image)}" alt="" class="game-cover" loading="lazy">`:""}
      </div>
      <div class="game-meta">${i(e.genres?.join(", ")||"")}</div>
      <h3 class="book-title">${a}</h3>
      ${s>0?`<div class="book-rating" aria-label="${s} out of 5 stars">${g(s)}</div>`:`<div class="game-meta">${i(e.released?.slice(0,4)||"")}</div>`}
    `,t.appendChild(n)}}function m(){const t=document.getElementById("game-stats"),e=r.playing?r.playing.length:0,n=r.completed?r.completed.length:0,a=r.backlog?r.backlog.length:0,s=r.dropped?r.dropped.length:0,l=e+n+a+s;t.innerHTML=`
    <p>Played <span>${n}</span></p>
    <p>Dropped <span>${s}</span></p>
    <p>Total tracked <span>${l}</span></p>
  `}function u(){const t=document.querySelectorAll(".sort-btn");t.forEach(e=>{e.setAttribute("aria-pressed",e.classList.contains("active")),e.addEventListener("click",n=>{t.forEach(a=>{a.classList.toggle("active",a===e),a.setAttribute("aria-pressed",a===e)}),n.target.id==="sort-rating"?o="rating":n.target.id==="sort-released"?o="released":o="recent",c()})})}
