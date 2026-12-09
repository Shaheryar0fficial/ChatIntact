import { render } from 'preact';
import { TakeoutPage } from './page';
import './takeout.css';

const root = document.getElementById('app');
if (root) render(<TakeoutPage />, root);
