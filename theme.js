const themeToggle = document.getElementById('theme-toggle');
themeToggle.innerHTML = `
        <svg aria-hidden="true" width="32" height="32" viewBox="0 0 32 32" fill="currentColor">
          <defs>
            <mask id="phase">
              <circle cx="16" cy="16" r="10" fill="white"/>
              <circle class="shadow" cx="16" cy="16" r="10" fill="black"/>
            </mask>
          </defs>
          <circle cx="16" cy="16" r="10" mask="url(#phase)"/>
          <path class="rays" d="M16 0v4m0 24v4M0 16h4m24 0h4M5 5l3 3m16 16 3 3M5 27l3-3M24 8l3-3" stroke="currentColor"/>
        </svg>
`;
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
