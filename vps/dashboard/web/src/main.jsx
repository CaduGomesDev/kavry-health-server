import { createRoot } from 'react-dom/client';
import '@fontsource-variable/geist';
import '@fontsource-variable/jetbrains-mono';
import './styles.css';
import App from './App.jsx';
import { iniciar } from './store.js';
import { aplicarTema } from './prefs.js';

aplicarTema();
iniciar();
createRoot(document.getElementById('root')).render(<App />);
