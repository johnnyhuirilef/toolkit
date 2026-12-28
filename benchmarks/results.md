# Results

Written by `pnpm nx bench benchmarks` on 2026-12-28. Read [how to interpret them](README.md) first.

- Apple M5, Node.js v26.15.1, mongo:7 in Docker on the same machine
- mongodb 7.9.1, mongoose 9.13.6, papr 17.1.1, zod 4.6.7, @code-lovers/mongo 0.6.0

## Reads

### Find 1 document by id

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| driver             |        0.15 |     0.14 to 0.17 |    1.00x |
| @code-lovers/mongo |        0.15 |     0.14 to 0.17 |    1.01x |
| mongoose           |        0.16 |     0.15 to 0.18 |    1.09x |
| mongoose `lean()`  |        0.16 |     0.15 to 0.17 |    1.03x |
| papr               |        0.15 |     0.14 to 0.16 |    1.00x |

### Find a sorted page of 20 documents

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| driver             |        0.18 |     0.17 to 0.19 |    1.00x |
| @code-lovers/mongo |        0.18 |     0.18 to 0.20 |    1.00x |
| mongoose           |        0.24 |     0.23 to 0.26 |    1.31x |
| mongoose `lean()`  |        0.19 |     0.18 to 0.20 |    1.03x |
| papr               |        0.19 |     0.18 to 0.20 |    1.01x |

### Find 1,000 documents

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| driver             |        1.66 |     1.61 to 1.86 |    1.00x |
| @code-lovers/mongo |        1.48 |     1.44 to 1.53 |    0.89x |
| mongoose           |        3.92 |     3.80 to 4.35 |    2.36x |
| mongoose `lean()`  |        1.69 |     1.64 to 1.90 |    1.01x |
| papr               |        1.67 |     1.62 to 1.91 |    1.00x |

## Writes

### Insert 1 document

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| driver             |        2.17 |     1.86 to 3.32 |    1.00x |
| @code-lovers/mongo |        2.12 |     1.87 to 3.25 |    0.98x |
| mongoose           |        2.57 |     2.22 to 3.93 |    1.19x |
| papr               |        2.14 |     1.91 to 3.21 |    0.99x |

### Insert 100 documents

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| driver             |        5.22 |     4.05 to 6.45 |    1.00x |
| @code-lovers/mongo |        5.27 |     3.83 to 6.57 |    1.01x |
| mongoose           |        11.7 |     9.40 to 14.2 |    2.25x |
| papr               |        4.22 |     3.11 to 6.00 |    0.81x |

### Update 1 document by id and return it

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| driver             |        2.08 |     1.64 to 3.26 |    1.00x |
| @code-lovers/mongo |        2.41 |     1.91 to 3.15 |    1.16x |
| mongoose           |        2.14 |     1.62 to 2.55 |    1.03x |
| papr               |        2.12 |     1.54 to 3.28 |    1.02x |

## Relations, database on the same machine

### 20 posts with their author

| Library                              | Median (ms) | Middle half (ms) | Compared |
| ------------------------------------ | ----------: | ---------------: | -------: |
| @code-lovers/mongo                   |        0.43 |     0.41 to 0.46 |    1.00x |
| @code-lovers/mongo, `query` strategy |        0.40 |     0.38 to 0.42 |    0.93x |
| mongoose                             |        0.53 |     0.51 to 0.58 |    1.25x |
| mongoose `lean()`                    |        0.43 |     0.41 to 0.46 |    1.01x |
| driver, 2 queries by hand            |        0.37 |     0.36 to 0.39 |    0.87x |

### 1,000 posts with their author

| Library                              | Median (ms) | Middle half (ms) | Compared |
| ------------------------------------ | ----------: | ---------------: | -------: |
| @code-lovers/mongo                   |        13.4 |     12.3 to 14.5 |    1.00x |
| @code-lovers/mongo, `query` strategy |        2.58 |     2.45 to 2.90 |    0.19x |
| mongoose                             |        5.42 |     5.21 to 5.88 |    0.41x |
| mongoose `lean()`                    |        3.41 |     3.23 to 3.80 |    0.25x |
| driver, 2 queries by hand            |        2.26 |     2.19 to 2.41 |    0.17x |

### 100 posts with their 3 newest comments

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| @code-lovers/mongo |        2.52 |     2.21 to 3.10 |    1.00x |
| mongoose           |        9.32 |     7.35 to 17.1 |    3.69x |
| mongoose `lean()`  |        7.07 |     6.05 to 9.30 |    2.81x |

### 20 posts with their author and 3 newest comments, each with its author

| Library                              | Median (ms) | Middle half (ms) | Compared |
| ------------------------------------ | ----------: | ---------------: | -------: |
| @code-lovers/mongo                   |        1.69 |     1.64 to 1.79 |    1.00x |
| @code-lovers/mongo, `query` strategy |        1.25 |     1.20 to 1.30 |    0.74x |
| mongoose                             |        3.32 |     3.11 to 3.73 |    1.96x |
| mongoose `lean()`                    |        2.69 |     2.52 to 3.08 |    1.59x |

## Relations, database at 6.0 ms

### 20 posts with their author

| Library                              | Median (ms) | Middle half (ms) | Compared |
| ------------------------------------ | ----------: | ---------------: | -------: |
| @code-lovers/mongo                   |        6.60 |     6.40 to 7.41 |    1.00x |
| @code-lovers/mongo, `query` strategy |        12.4 |     12.1 to 13.3 |    1.89x |
| mongoose                             |        13.9 |     13.5 to 14.4 |    2.11x |
| mongoose `lean()`                    |        12.8 |     12.4 to 13.2 |    1.94x |
| driver, 2 queries by hand            |        12.4 |     12.0 to 13.0 |    1.88x |

### 1,000 posts with their author

| Library                              | Median (ms) | Middle half (ms) | Compared |
| ------------------------------------ | ----------: | ---------------: | -------: |
| @code-lovers/mongo                   |        24.4 |     22.8 to 25.6 |    1.00x |
| @code-lovers/mongo, `query` strategy |        22.0 |     20.4 to 23.5 |    0.90x |
| mongoose                             |        40.3 |     37.8 to 46.0 |    1.65x |
| mongoose `lean()`                    |        32.8 |     30.5 to 34.0 |    1.34x |
| driver, 2 queries by hand            |        28.9 |     27.3 to 31.0 |    1.19x |

### 100 posts with their 3 newest comments

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| @code-lovers/mongo |        8.41 |     8.18 to 9.06 |    1.00x |
| mongoose           |        28.6 |     22.9 to 32.8 |    3.40x |
| mongoose `lean()`  |        25.5 |     22.1 to 30.8 |    3.04x |

### 20 posts with their author and 3 newest comments, each with its author

| Library                              | Median (ms) | Middle half (ms) | Compared |
| ------------------------------------ | ----------: | ---------------: | -------: |
| @code-lovers/mongo                   |        8.16 |     7.74 to 9.06 |    1.00x |
| @code-lovers/mongo, `query` strategy |        19.9 |     19.1 to 20.4 |    2.43x |
| mongoose                             |        29.6 |     28.0 to 33.0 |    3.63x |
| mongoose `lean()`                    |        27.6 |     24.7 to 29.4 |    3.38x |
