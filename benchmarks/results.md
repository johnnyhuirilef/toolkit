# Results

Written by `pnpm nx bench benchmarks` on 2026-12-27. Read [how to interpret them](README.md) first.

- Apple M5, Node.js v26.15.1, mongo:7 in Docker on the same machine
- mongodb 7.9.1, mongoose 9.13.6, papr 17.1.1, zod 4.6.7, @code-lovers/mongo 0.6.0

## Reads

### Find 1 document by id

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| driver             |        0.15 |     0.15 to 0.17 |    1.00x |
| @code-lovers/mongo |        0.15 |     0.14 to 0.17 |    0.98x |
| mongoose           |        0.16 |     0.15 to 0.18 |    1.05x |
| mongoose `lean()`  |        0.15 |     0.15 to 0.17 |    1.00x |
| papr               |        0.15 |     0.14 to 0.16 |    0.99x |

### Find a sorted page of 20 documents

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| driver             |        0.18 |     0.17 to 0.19 |    1.00x |
| @code-lovers/mongo |        0.18 |     0.17 to 0.19 |    1.01x |
| mongoose           |        0.23 |     0.22 to 0.24 |    1.28x |
| mongoose `lean()`  |        0.19 |     0.18 to 0.19 |    1.03x |
| papr               |        0.18 |     0.17 to 0.19 |    1.01x |

### Find 1,000 documents

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| driver             |        1.51 |     1.46 to 1.70 |    1.00x |
| @code-lovers/mongo |        1.52 |     1.47 to 1.72 |    1.00x |
| mongoose           |        3.94 |     3.76 to 4.49 |    2.60x |
| mongoose `lean()`  |        1.58 |     1.49 to 2.05 |    1.04x |
| papr               |        1.53 |     1.46 to 2.03 |    1.01x |

## Writes

### Insert 1 document

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| driver             |        2.04 |     1.65 to 2.96 |    1.00x |
| @code-lovers/mongo |        2.06 |     1.72 to 2.71 |    1.01x |
| mongoose           |        2.58 |     2.13 to 4.28 |    1.27x |
| papr               |        2.03 |     1.77 to 3.06 |    1.00x |

### Insert 100 documents

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| driver             |        5.43 |     4.04 to 6.35 |    1.00x |
| @code-lovers/mongo |        4.60 |     3.15 to 5.91 |    0.85x |
| mongoose           |        10.8 |     8.83 to 13.0 |    1.98x |
| papr               |        5.41 |     3.35 to 6.27 |    1.00x |

### Update 1 document by id and return it

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| driver             |        1.58 |     1.14 to 2.30 |    1.00x |
| @code-lovers/mongo |        2.01 |     1.32 to 2.72 |    1.27x |
| mongoose           |        1.90 |     1.30 to 2.61 |    1.20x |
| papr               |        1.76 |     1.23 to 2.43 |    1.11x |

## Relations, database on the same machine

### 20 posts with their author

| Library                   | Median (ms) | Middle half (ms) | Compared |
| ------------------------- | ----------: | ---------------: | -------: |
| @code-lovers/mongo        |        0.42 |     0.40 to 0.44 |    1.00x |
| mongoose                  |        0.49 |     0.47 to 0.51 |    1.16x |
| mongoose `lean()`         |        0.41 |     0.39 to 0.43 |    0.97x |
| driver, 2 queries by hand |        0.37 |     0.35 to 0.39 |    0.88x |

### 1,000 posts with their author

| Library                   | Median (ms) | Middle half (ms) | Compared |
| ------------------------- | ----------: | ---------------: | -------: |
| @code-lovers/mongo        |        12.5 |     12.0 to 13.6 |    1.00x |
| mongoose                  |        4.97 |     4.74 to 5.35 |    0.40x |
| mongoose `lean()`         |        3.16 |     3.03 to 3.45 |    0.25x |
| driver, 2 queries by hand |        2.08 |     2.00 to 2.21 |    0.17x |

### 100 posts with their 3 newest comments

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| @code-lovers/mongo |        2.51 |     2.23 to 3.32 |    1.00x |
| mongoose           |        7.51 |     6.47 to 10.6 |    3.00x |
| mongoose `lean()`  |        7.47 |     5.97 to 12.7 |    2.98x |

### 20 posts with their author and 3 newest comments, each with its author

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| @code-lovers/mongo |        1.68 |     1.64 to 1.78 |    1.00x |
| mongoose           |        3.18 |     2.97 to 3.58 |    1.89x |
| mongoose `lean()`  |        2.59 |     2.44 to 2.93 |    1.54x |

## Relations, database at 5.4 ms

### 20 posts with their author

| Library                   | Median (ms) | Middle half (ms) | Compared |
| ------------------------- | ----------: | ---------------: | -------: |
| @code-lovers/mongo        |        6.01 |     5.80 to 6.42 |    1.00x |
| mongoose                  |        12.6 |     12.4 to 13.2 |    2.10x |
| mongoose `lean()`         |        11.6 |     11.4 to 12.4 |    1.94x |
| driver, 2 queries by hand |        11.3 |     11.0 to 11.9 |    1.87x |

### 1,000 posts with their author

| Library                   | Median (ms) | Middle half (ms) | Compared |
| ------------------------- | ----------: | ---------------: | -------: |
| @code-lovers/mongo        |        30.6 |     28.5 to 36.4 |    1.00x |
| mongoose                  |        37.8 |     35.5 to 41.4 |    1.23x |
| mongoose `lean()`         |        29.7 |     27.5 to 32.0 |    0.97x |
| driver, 2 queries by hand |        27.3 |     25.7 to 28.5 |    0.89x |

### 100 posts with their 3 newest comments

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| @code-lovers/mongo |        7.88 |     7.59 to 8.30 |    1.00x |
| mongoose           |        28.4 |     21.5 to 32.0 |    3.61x |
| mongoose `lean()`  |        26.1 |     21.1 to 34.2 |    3.31x |

### 20 posts with their author and 3 newest comments, each with its author

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| @code-lovers/mongo |        7.64 |     7.08 to 8.77 |    1.00x |
| mongoose           |        29.0 |     25.2 to 33.1 |    3.80x |
| mongoose `lean()`  |        27.4 |     24.6 to 30.3 |    3.59x |
