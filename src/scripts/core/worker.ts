/// <reference lib="webworker" />
/** Runs "The Stack" renderer off the main thread (OffscreenCanvas). */
import { serve } from '../gl/runtime';
import { createRenderer } from './renderer';

serve(createRenderer);
