# Results

Written by `pnpm nx bench benchmarks` on 2026-12-27. Read [how to interpret them](README.md) first.

- Apple M5, Node.js v26.15.1, mongo:7 in Docker on the same machine
- mongodb 7.9.1, mongoose 9.13.6, papr 17.1.1, zod 4.6.7, @code-lovers/mongo 0.6.0

## Reads

### Find 1 document by id

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| driver             |        0.15 |     0.14 to 0.17 |    1.00x |
| @code-lovers/mongo |        0.15 |     0.14 to 0.17 |    1.00x |
| mongoose           |        0.17 |     0.15 to 0.19 |    1.08x |
| mongoose `lean()`  |        0.16 |     0.15 to 0.17 |    1.02x |
| papr               |        0.15 |     0.14 to 0.17 |    1.00x |

### Find a sorted page of 20 documents

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| driver             |        0.18 |     0.17 to 0.19 |    1.00x |
| @code-lovers/mongo |        0.18 |     0.17 to 0.19 |    1.00x |
| mongoose           |        0.23 |     0.22 to 0.24 |    1.25x |
| mongoose `lean()`  |        0.18 |     0.17 to 0.19 |    1.01x |
| papr               |        0.18 |     0.17 to 0.19 |    1.00x |

### Find 1,000 documents

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| driver             |        1.54 |     1.46 to 1.91 |    1.00x |
| @code-lovers/mongo |        1.50 |     1.45 to 1.99 |    0.97x |
| mongoose           |        4.03 |     3.71 to 5.04 |    2.62x |
| mongoose `lean()`  |        1.55 |     1.46 to 2.02 |    1.01x |
| papr               |        1.53 |     1.45 to 1.89 |    1.00x |

## Writes

### Insert 1 document

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| driver             |        2.14 |     1.83 to 3.12 |    1.00x |
| @code-lovers/mongo |        2.02 |     1.77 to 2.71 |    0.95x |
| mongoose           |        2.45 |     2.02 to 3.35 |    1.15x |
| papr               |        1.96 |     1.60 to 2.63 |    0.92x |

### Insert 100 documents

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| driver             |        5.37 |     3.51 to 6.37 |    1.00x |
| @code-lovers/mongo |        5.35 |     3.28 to 6.07 |    1.00x |
| mongoose           |        8.82 |     6.05 to 10.8 |    1.64x |
| papr               |        5.30 |     3.24 to 6.18 |    0.99x |

### Update 1 document by id and return it

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| driver             |        1.82 |     1.51 to 2.28 |    1.00x |
| @code-lovers/mongo |        2.14 |     1.58 to 2.57 |    1.17x |
| mongoose           |        2.21 |     1.78 to 2.89 |    1.21x |
| papr               |        1.85 |     1.40 to 2.23 |    1.01x |

## Relations, database on the same machine

### 20 posts with their author

| Library                   | Median (ms) | Middle half (ms) | Compared |
| ------------------------- | ----------: | ---------------: | -------: |
| @code-lovers/mongo        |        0.42 |     0.41 to 0.45 |    1.00x |
| mongoose                  |        0.51 |     0.49 to 0.53 |    1.19x |
| mongoose `lean()`         |        0.41 |     0.39 to 0.42 |    0.96x |
| driver, 2 queries by hand |        0.36 |     0.35 to 0.38 |    0.85x |

### 1,000 posts with their author

| Library                   | Median (ms) | Middle half (ms) | Compared |
| ------------------------- | ----------: | ---------------: | -------: |
| @code-lovers/mongo        |        14.6 |     13.5 to 15.2 |    1.00x |
| mongoose                  |        6.19 |     5.38 to 8.07 |    0.43x |
| mongoose `lean()`         |        3.58 |     3.32 to 4.03 |    0.25x |
| driver, 2 queries by hand |        2.33 |     2.07 to 2.69 |    0.16x |

### 100 posts with their 3 newest comments

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| @code-lovers/mongo |        2.61 |     2.31 to 3.32 |    1.00x |
| mongoose           |        8.99 |     7.34 to 20.1 |    3.44x |
| mongoose `lean()`  |        9.74 |     7.15 to 18.6 |    3.73x |

### 20 posts with their author and 3 newest comments, each with its author

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| @code-lovers/mongo |        1.69 |     1.65 to 1.76 |    1.00x |
| mongoose           |        3.11 |     2.96 to 3.47 |    1.83x |
| mongoose `lean()`  |        2.60 |     2.47 to 2.82 |    1.53x |

## Relations, database at 5.5 ms

### 20 posts with their author

| Library                   | Median (ms) | Middle half (ms) | Compared |
| ------------------------- | ----------: | ---------------: | -------: |
| @code-lovers/mongo        |        6.00 |     5.85 to 6.46 |    1.00x |
| mongoose                  |        12.8 |     12.1 to 13.6 |    2.13x |
| mongoose `lean()`         |        11.8 |     11.5 to 12.2 |    1.96x |
| driver, 2 queries by hand |        11.2 |     11.0 to 11.9 |    1.87x |

### 1,000 posts with their author

| Library                   | Median (ms) | Middle half (ms) | Compared |
| ------------------------- | ----------: | ---------------: | -------: |
| @code-lovers/mongo        |        28.8 |     27.6 to 35.9 |    1.00x |
| mongoose                  |        37.9 |     32.7 to 41.2 |    1.32x |
| mongoose `lean()`         |        30.4 |     28.1 to 33.4 |    1.06x |
| driver, 2 queries by hand |        25.5 |     24.0 to 27.4 |    0.89x |

### 100 posts with their 3 newest comments

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| @code-lovers/mongo |        8.00 |     7.60 to 8.99 |    1.00x |
| mongoose           |        25.7 |     22.1 to 30.1 |    3.22x |
| mongoose `lean()`  |        23.5 |     19.9 to 28.7 |    2.94x |

### 20 posts with their author and 3 newest comments, each with its author

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| @code-lovers/mongo |        7.73 |     7.47 to 10.7 |    1.00x |
| mongoose           |        29.5 |     26.3 to 32.0 |    3.82x |
| mongoose `lean()`  |        26.5 |     24.7 to 29.6 |    3.43x |
