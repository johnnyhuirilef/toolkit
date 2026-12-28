# Results

Written by `pnpm nx bench benchmarks` on 2026-12-28. Read [how to interpret them](README.md) first.

- Apple M5, Node.js v26.15.1, mongo:7 in Docker on the same machine
- mongodb 7.9.1, mongoose 9.13.6, papr 17.1.1, zod 4.6.7, @code-lovers/mongo 0.6.0

## Reads

### Find 1 document by id

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| driver             |        0.15 |     0.14 to 0.16 |    1.00x |
| @code-lovers/mongo |        0.15 |     0.14 to 0.16 |    1.01x |
| mongoose           |        0.16 |     0.15 to 0.17 |    1.08x |
| mongoose `lean()`  |        0.15 |     0.14 to 0.17 |    1.03x |
| papr               |        0.15 |     0.14 to 0.17 |    1.02x |

### Find a sorted page of 20 documents

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| driver             |        0.18 |     0.18 to 0.19 |    1.00x |
| @code-lovers/mongo |        0.19 |     0.18 to 0.20 |    1.02x |
| mongoose           |        0.25 |     0.23 to 0.26 |    1.33x |
| mongoose `lean()`  |        0.19 |     0.18 to 0.21 |    1.05x |
| papr               |        0.19 |     0.18 to 0.19 |    1.01x |

### Find 1,000 documents

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| driver             |        1.64 |     1.59 to 1.75 |    1.00x |
| @code-lovers/mongo |        1.49 |     1.44 to 1.57 |    0.91x |
| mongoose           |        4.72 |     4.53 to 5.17 |    2.89x |
| mongoose `lean()`  |        1.73 |     1.64 to 2.02 |    1.06x |
| papr               |        1.64 |     1.59 to 1.79 |    1.01x |

## Writes

### Insert 1 document

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| driver             |        1.95 |     1.56 to 2.60 |    1.00x |
| @code-lovers/mongo |        2.15 |     1.66 to 3.38 |    1.10x |
| mongoose           |        2.59 |     1.86 to 3.93 |    1.33x |
| papr               |        2.05 |     1.74 to 3.22 |    1.05x |

### Insert 100 documents

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| driver             |        4.24 |     3.35 to 6.08 |    1.00x |
| @code-lovers/mongo |        4.71 |     3.44 to 6.46 |    1.11x |
| mongoose           |        7.52 |     6.14 to 9.48 |    1.77x |
| papr               |        4.49 |     3.15 to 6.02 |    1.06x |

### Update 1 document by id and return it

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| driver             |        1.88 |     1.36 to 3.04 |    1.00x |
| @code-lovers/mongo |        2.51 |     1.79 to 4.03 |    1.33x |
| mongoose           |        2.70 |     2.05 to 4.00 |    1.43x |
| papr               |        2.27 |     1.83 to 3.31 |    1.21x |

## Relations, database on the same machine

### 20 posts with their author

| Library                              | Median (ms) | Middle half (ms) | Compared |
| ------------------------------------ | ----------: | ---------------: | -------: |
| @code-lovers/mongo                   |        0.42 |     0.40 to 0.44 |    1.00x |
| @code-lovers/mongo, `query` strategy |        0.40 |     0.38 to 0.42 |    0.95x |
| mongoose                             |        0.51 |     0.50 to 0.54 |    1.23x |
| mongoose `lean()`                    |        0.42 |     0.40 to 0.45 |    1.00x |
| driver, 2 queries by hand            |        0.36 |     0.34 to 0.38 |    0.85x |

### 1,000 posts with their author

| Library                              | Median (ms) | Middle half (ms) | Compared |
| ------------------------------------ | ----------: | ---------------: | -------: |
| @code-lovers/mongo                   |        12.2 |     11.7 to 13.5 |    1.00x |
| @code-lovers/mongo, `query` strategy |        2.75 |     2.65 to 2.89 |    0.23x |
| mongoose                             |        5.69 |     5.37 to 6.03 |    0.47x |
| mongoose `lean()`                    |        3.47 |     3.31 to 3.75 |    0.28x |
| driver, 2 queries by hand            |        2.24 |     2.18 to 2.33 |    0.18x |

### 100 posts with their 3 newest comments

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| @code-lovers/mongo |        2.59 |     2.25 to 3.10 |    1.00x |
| mongoose           |        9.75 |     7.85 to 18.7 |    3.76x |
| mongoose `lean()`  |        7.54 |     6.60 to 11.2 |    2.91x |

### 20 posts with their author and 3 newest comments, each with its author

| Library                              | Median (ms) | Middle half (ms) | Compared |
| ------------------------------------ | ----------: | ---------------: | -------: |
| @code-lovers/mongo                   |        1.71 |     1.67 to 1.78 |    1.00x |
| @code-lovers/mongo, `query` strategy |        1.27 |     1.23 to 1.32 |    0.74x |
| mongoose                             |        3.35 |     3.13 to 3.71 |    1.96x |
| mongoose `lean()`                    |        2.73 |     2.56 to 3.15 |    1.60x |

## Relations, database at 5.5 ms

### 20 posts with their author

| Library                              | Median (ms) | Middle half (ms) | Compared |
| ------------------------------------ | ----------: | ---------------: | -------: |
| @code-lovers/mongo                   |        6.21 |     5.93 to 6.83 |    1.00x |
| @code-lovers/mongo, `query` strategy |        11.5 |     11.3 to 11.9 |    1.85x |
| mongoose                             |        12.9 |     12.1 to 13.8 |    2.07x |
| mongoose `lean()`                    |        12.2 |     11.7 to 13.0 |    1.96x |
| driver, 2 queries by hand            |        11.4 |     11.0 to 12.0 |    1.83x |

### 1,000 posts with their author

| Library                              | Median (ms) | Middle half (ms) | Compared |
| ------------------------------------ | ----------: | ---------------: | -------: |
| @code-lovers/mongo                   |        23.2 |     22.1 to 24.6 |    1.00x |
| @code-lovers/mongo, `query` strategy |        18.5 |     17.5 to 19.7 |    0.80x |
| mongoose                             |        35.2 |     33.7 to 37.9 |    1.52x |
| mongoose `lean()`                    |        30.3 |     29.0 to 31.4 |    1.31x |
| driver, 2 queries by hand            |        28.9 |     26.9 to 30.4 |    1.25x |

### 100 posts with their 3 newest comments

| Library            | Median (ms) | Middle half (ms) | Compared |
| ------------------ | ----------: | ---------------: | -------: |
| @code-lovers/mongo |        7.86 |     7.63 to 8.72 |    1.00x |
| mongoose           |        24.2 |     20.2 to 27.5 |    3.08x |
| mongoose `lean()`  |        21.2 |     18.9 to 25.3 |    2.69x |

### 20 posts with their author and 3 newest comments, each with its author

| Library                              | Median (ms) | Middle half (ms) | Compared |
| ------------------------------------ | ----------: | ---------------: | -------: |
| @code-lovers/mongo                   |        8.32 |     7.80 to 9.68 |    1.00x |
| @code-lovers/mongo, `query` strategy |        19.5 |     18.8 to 20.2 |    2.35x |
| mongoose                             |        27.0 |     25.5 to 30.4 |    3.24x |
| mongoose `lean()`                    |        25.3 |     24.0 to 27.7 |    3.05x |
