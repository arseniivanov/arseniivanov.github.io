import { marked, Marked } from 'marked';
import markedFootnote from 'marked-footnote';

const obsidianLinkExtension = {
  name: 'obsidianLink',
  level: 'inline',
  // Start checking when we see '[['
  start(src) { return src.indexOf('[['); },
  
  tokenizer(src) {
    // Regex to capture [[Target]] or [[Target|Alias]]
    // We check for ^[[ to ensure we don't accidentally capture ![[
    const rule = /^\[\[([^\]]+)\]\]/;
    const match = rule.exec(src);
    
    // Only match if it's NOT an image (checked by previous extension or simple logic)
    // But since marked processes tokens in order, and '![[' doesn't match '^[[', we are safe.
    if (match) {
      return {
        type: 'obsidianLink',
        raw: match[0],
        text: match[1].trim(), 
      };
    }
  },
  
  renderer(token) {
    // Handle pipes: [[Post Title|Custom Text]]
    const parts = token.text.split('|');
    const targetTitle = parts[0].trim();
    const displayText = parts[1] ? parts[1].trim() : targetTitle;

    // --- THE LOOKUP LOGIC ---
    // We search the global 'allPosts' array to find the ID corresponding to the Title.
    // We use toLowerCase() to make it case-insensitive.
    const foundPost = allPosts.find(post => 
      post.title.toLowerCase() === targetTitle.toLowerCase()
    );

    if (foundPost) {
      // Success: We found the ID (e.g., "attention-softmax") from the title
      return `<a href="#${foundPost.id}" class="internal-link" data-post-id="${foundPost.id}">${displayText}</a>`;
    } else {
      // Fallback: Post not found (or maybe the user typed the ID directly?)
      // Let's check if they used the ID instead of the title just in case
      const foundById = allPosts.find(post => post.id === targetTitle);
      
      if (foundById) {
        return `<a href="#${foundById.id}" class="internal-link">${displayText}</a>`;
      }

      // Broken link style
      return `<span style="color: red;" title="Post not found: ${targetTitle}">${displayText}</span>`;
    }
  }
};

const obsidianImageExtension = {
  name: 'obsidianImage',
  level: 'inline',
  start(src) { return src.indexOf('![['); },
  tokenizer(src, tokens) {
    const rule = /^!\[\[([^\]]+)\]\]/;
    const match = rule.exec(src);
    if (match) {
      return {
        type: 'obsidianImage',
        raw: match[0],
        text: match[1].trim(),
      };
    }
  },
  renderer(token) {
    return `<img src="/blog/assets/${token.text}" alt="${token.text}">`;
  }
};

const myMarked = new Marked();
myMarked.use({ extensions: [obsidianImageExtension, obsidianLinkExtension] }, markedFootnote());

function renderPost(markdown) {
  const dropdownMarker = '--DROP-DOWN--';
  const markerIndex = markdown.indexOf(dropdownMarker);

  if (markerIndex === -1) {
    return myMarked.parse(markdown);
  }

  const article = markdown.slice(0, markerIndex);
  const dropdownContent = markdown
    .slice(markerIndex + dropdownMarker.length)
    .split('\n')
    .map(line => {
      const trimmedLine = line.trim();
      if (!trimmedLine || /^\*\*.+\*\*:$/.test(trimmedLine)) return line;
      return `- ${trimmedLine}`;
    })
    .join('\n');

  return `${myMarked.parse(article)}
    <details class="blog-dropdown">
      <summary>Blogs that I find meaningful in various fields</summary>
      <div class="blog-dropdown-content">
        ${myMarked.parse(dropdownContent)}
      </div>
    </details>`;
}

const themeToggle = document.getElementById('theme-toggle');
const docElement = document.documentElement;

const applyTheme = (theme) => {
  docElement.setAttribute('data-theme', theme);
  themeToggle.setAttribute('aria-pressed', theme === 'dark');
  themeToggle.title = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
  localStorage.setItem('theme', theme);
};

const savedTheme = localStorage.getItem('theme');
const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
const initialTheme = savedTheme || (prefersDark ? 'dark' : 'light');
applyTheme(initialTheme);

themeToggle.addEventListener('click', () => {
  const newTheme = docElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
  applyTheme(newTheme);
});

const archiveContainer = document.getElementById('archive-links');
const contentContainer = document.querySelector('.blog-content');
const tagsContainer = document.getElementById('tags-container');

let allPosts = [];

async function initBlog() {
  try {
    const response = await fetch('/blog/posts.json');
    if (!response.ok) throw new Error('Network response was not ok.');
    allPosts = await response.json();
    allPosts.sort((a, b) => new Date(b.date) - new Date(a.date));

    generateArchive(allPosts);
    generateTags(allPosts);
    
    handleRouting(); // Handle initial page load
    window.addEventListener('hashchange', handleRouting); // Handle back/forward navigation

  } catch (error) {
    console.error('Failed to initialize blog:', error);
    contentContainer.innerHTML = `<p>Error: Could not load blog posts.</p>`;
  }
}

function generateArchive(posts) {
  const archive = posts.reduce((acc, post) => {
    const postDate = new Date(post.date);
    const year = postDate.getFullYear();
    const month = postDate.toLocaleString('default', { month: 'long' });
    const yearMonth = `${month} ${year}`;
    
    if (!acc[yearMonth]) {
      acc[yearMonth] = [];
    }
    acc[yearMonth].push(post);
    return acc;
  }, {});

  let archiveHTML = '';
  const sortedMonths = Object.keys(archive).sort((a, b) => new Date(b) - new Date(a));

  for (const month of sortedMonths) {
    archiveHTML += `<div class="month-section"><h3>${month}</h3>`;
    archive[month].forEach(post => {
      archiveHTML += `<a href="#${post.id}" data-post-id="${post.id}">${post.title}</a>`;
    });
    archiveHTML += `</div>`;
  }
  archiveContainer.innerHTML = archiveHTML;
}

function generateTags(posts) {
  const topics = [...new Set(posts.flatMap(post => post.tags))].sort();
  for (const topic of [null, ...topics]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tag';
    button.textContent = topic ?? 'All posts';
    button.setAttribute('aria-pressed', topic === null);
    button.addEventListener('click', () => {
      tagsContainer.querySelector('[aria-pressed="true"]').setAttribute('aria-pressed', 'false');
      button.setAttribute('aria-pressed', 'true');
      generateArchive(topic === null ? posts : posts.filter(post => post.tags.includes(topic)));
      highlightPost();
    });
    tagsContainer.append(button);
  }
}

function currentPost() {
  const postId = window.location.hash.slice(1);
  return allPosts.find(post => post.id === postId) ?? allPosts[0];
}

function highlightPost() {
  const current = currentPost();
  for (const link of archiveContainer.querySelectorAll('a')) {
    if (link.dataset.postId === current?.id) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}

async function loadPost(postFile) {
  try {
    contentContainer.innerHTML = `<p>Loading...</p>`;
    const response = await fetch(`/blog/posts/${postFile}`);
    if (!response.ok) throw new Error(`Could not fetch ${postFile}`);
    const markdown = await response.text();
    contentContainer.innerHTML = renderPost(markdown);

    if (window.innerWidth <= 768 && window.location.hash) {
      contentContainer.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

  } catch (error) {
    console.error('Error loading post:', error);
    contentContainer.innerHTML = `<p>Sorry, could not load the selected post.</p>`;
  }
}

function handleRouting() {
  const postToLoad = currentPost();
  if (postToLoad) {
    loadPost(postToLoad.file);
    highlightPost();
  }
}

initBlog();
