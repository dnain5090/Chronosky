'use strict';

const runtime = 'https://cdn.jsdelivr.net/pyodide/v0.29.3/full/';
const mount = '/science-inputs';
const runSearch = `
import json
import sys

sys.path.insert(0, '/science-engine')
from orbithunter.search import search

def search_selected_files():
    paths = [f'/science-inputs/input-{index}.fits' for index in range(8)]
    try:
        result = search(paths[:3], paths[3:6], *paths[6:])
        return json.dumps({'result': result}, allow_nan=False)
    except MemoryError:
        return json.dumps({'error': 'This device ran out of memory. Try again on a desktop with more memory.'})
    except (ValueError, TypeError, KeyError, IndexError, OSError) as error:
        return json.dumps({'error': str(error)[:240]})

search_selected_files()
`;

function progress(message) {
  self.postMessage({stage: 'progress', message});
}

self.addEventListener('message', async ({data: {files}}) => {
  let pyodide;
  try {
    progress('Loading the search engine. The first run needs an internet connection.');
    importScripts(runtime + 'pyodide.js');
    pyodide = await loadPyodide({indexURL: runtime, packages: ['astropy', 'scipy']});
    const response = await fetch('/api/search/engine');
    if (!response.ok) throw new Error('Unable to load the engine source.');
    pyodide.unpackArchive(await response.arrayBuffer(), 'zip', {extractDir: '/science-engine'});
    pyodide.FS.mkdirTree(mount);
    const blobs = files.map((data, index) => ({name: 'input-' + index + '.fits', data}));
    // Read the selected files directly. Copying every full FITS exposure into memory doubles the cost.
    pyodide.FS.mount(pyodide.FS.filesystems.WORKERFS, {blobs}, mount);
  } catch (error) {
    console.error('OrbitHunter could not start the browser engine.', error);
    self.postMessage({stage: 'error', message: 'Couldn’t load the search engine. Check your connection and try again in a current desktop browser.'});
    return;
  }

  try {
    progress('Searching your three visits. Full-size images may take several minutes.');
    const payload = JSON.parse(pyodide.runPython(runSearch));
    if (payload.error) self.postMessage({stage: 'error', message: 'Check your FITS files. ' + payload.error});
    else self.postMessage({stage: 'complete', payload: {kind: 'upload', title: 'Your images', result: payload.result}});
  } catch (error) {
    console.error('OrbitHunter browser search stopped.', error);
    self.postMessage({stage: 'error', message: 'The search stopped. Close other tabs or try again on a desktop with more memory.'});
  }
}, {once: true});
