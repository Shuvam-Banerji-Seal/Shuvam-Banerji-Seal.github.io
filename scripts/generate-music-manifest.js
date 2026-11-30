#!/usr/bin/env node

/**
 * Generate Music Library Manifest
 * Scans the assets_for_my_website/Music directory and creates a JSON manifest
 */

import { existsSync, readdirSync, mkdirSync, writeFileSync, statSync } from 'fs';
import { join, dirname, extname, basename, relative } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const MUSIC_DIR = join(__dirname, '../assets_for_my_website/Music');
const OUTPUT_FILE = join(__dirname, '../public/music-library.json');
// GitHub LFS media URL base (serves actual files, not pointer files)
const GITHUB_MEDIA_BASE = 'https://media.githubusercontent.com/media/Shuvam-Banerji-Seal/assets_for_my_website/main';

function scanMusicDirectory(dir, baseFolder = '') {
    const tracks = [];

    try {
        const items = readdirSync(dir, { withFileTypes: true });

        for (const item of items) {
            const fullPath = join(dir, item.name);
            const relativePath = relative(join(__dirname, '../assets_for_my_website'), fullPath);

            if (item.isDirectory()) {
                // Recursively scan subdirectories
                const folderName = baseFolder ? `${baseFolder}` : item.name;
                tracks.push(...scanMusicDirectory(fullPath, folderName));
            } else if (item.isFile()) {
                // Check if it's a music file
                const ext = extname(item.name).toLowerCase();
                // Skip empty files: they cannot play and the CDN answers 404.
                if (['.mp3', '.opus', '.m4a', '.ogg', '.wav'].includes(ext) && statSync(fullPath).size > 0) {
                    // Extract metadata from filename and path
                    const folder = baseFolder || basename(dir);
                    const title = basename(item.name, ext);

                    // URL-encode the path for GitHub media URL
                    const encodedPath = relativePath.replace(/\\/g, '/').split('/').map(segment => encodeURIComponent(segment)).join('/');

                    tracks.push({
                        title: title,
                        artist: inferArtist(folder, title),
                        folder: folder,
                        // Local path for development
                        file: `/assets_for_my_website/${relativePath.replace(/\\/g, '/')}`,
                        // GitHub media URL for production (properly serves LFS files)
                        cdnUrl: `${GITHUB_MEDIA_BASE}/${encodedPath}`
                    });
                }
            }
        }
    } catch (error) {
        console.error(`Error scanning directory ${dir}:`, error.message);
    }

    return tracks;
}

function inferArtist(folder, title) {
    // Try to infer artist from folder name or title
    if (folder.includes('Ishaan')) return 'Ishaan OST';
    if (folder.includes('Pokemon') || folder.includes('Pokémon')) return 'Pokémon';
    if (folder.includes('Suka')) return '終末なにしてますか';
    if (folder.includes('Hannah') || folder.includes('Hanna')) return 'Hannah Montana';
    if (folder.includes('Kuraki')) return 'Mai Kuraki';
    if (folder.includes('See')) return 'See & Feel';

    // Try to extract from title ("Artist - Song"). Most files are named
    // "052 - Song", where the prefix is a track number, not an artist:
    // only use the prefix when it contains a letter.
    if (title.includes('-')) {
        const prefix = title.split('-')[0].trim();
        if (/\p{L}/u.test(prefix)) {
            return prefix;
        }
    }

    return folder; // Fallback to folder name
}

function main() {
    console.log('Scanning music directory...');
    console.log('Music directory:', MUSIC_DIR);

    if (!existsSync(MUSIC_DIR)) {
        console.error('Music directory not found! Make sure the submodule is initialized.');
        console.error('Run: git submodule update --init --recursive');
        process.exit(1);
    }

    const tracks = scanMusicDirectory(MUSIC_DIR);

    console.log(`Found ${tracks.length} music files`);

    // Ensure public directory exists
    const publicDir = dirname(OUTPUT_FILE);
    if (!existsSync(publicDir)) {
        mkdirSync(publicDir, { recursive: true });
    }

    // Write the manifest
    writeFileSync(OUTPUT_FILE, JSON.stringify(tracks, null, 2));

    console.log(`Music library manifest created: ${OUTPUT_FILE}`);
    console.log(`Total tracks: ${tracks.length}`);

    // Group by folder for summary
    const byFolder = {};
    tracks.forEach(track => {
        byFolder[track.folder] = (byFolder[track.folder] || 0) + 1;
    });

    console.log('\nTracks by folder:');
    Object.entries(byFolder).sort().forEach(([folder, count]) => {
        console.log(`  ${folder}: ${count} songs`);
    });
}

main();
